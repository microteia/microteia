import type { WorkflowContext } from '../../../domain/entities/WorkflowContext';
import type { IWorkflowMutationRepository } from '../../../domain/repositories/IWorkflowMutationRepository';
import type { IScreenDefinitionProvider } from '../../../domain/repositories/IScreenDefinitionProvider';
import { createSchemaContext } from '../../../domain/schema/pathResolver';
import {
  coerceWriteValue,
  flattenDataLeaves,
  resolveLeafType,
  resolveWritableTable,
  setValueAtPath,
  validateRemoveSpec,
  validateUpsertSpec,
  validateWritablePath,
} from '../../../domain/schema/mutationSpec';
import type { RecordWriteVia, RemoveSpec, ResolvedWritableTable, UpsertSpec } from '../../../domain/schema/mutationSpec';
import { RECORD_CREATED_VIA_FIELD, RECORD_UPDATED_VIA_FIELD } from '../../../domain/schema/mutationSpec';
import { RECORD_PORTAL_VERIFIED_FIELD, type PortalVerifiedIdentity } from '../../../domain/schema/portalIdentity';
import { RECORD_SEED_AUTHOR, RECORD_SEED_VIA } from '../../../domain/schema/screenSeed';
import { ruleIssueParams } from '../../../domain/schema/fieldRules';
import type { DescribableIssue } from '../../../domain/schema/fieldRules';
import { collectDerivedFieldKeys, formatAndValidateRecord, seedFieldDefaults, tableMentionsBusinessDays } from '../../../domain/schema/recordRules';
import { isEmptyRuleValue } from '../../../domain/schema/fieldRulePresets';
import { withAmbientTimeZone } from '../../../domain/schema/clockGate';
import { withAmbientBusinessCalendars } from '../../../domain/schema/time/businessDaysGate';
import { businessCalendarsFor } from '../../../domain/services/businessCalendarScope';
import {
  diffRecordKeys,
  planRecordKeys,
  RECORD_KEY_REFS_FIELD,
  storedRecordKeyRefs,
} from '../../../domain/schema/recordKeys';
import { resolveEntity, resolveRecordKeys, resolveRecordSequences } from '../../../domain/schema/screenEntity';
import type { RecordSequenceEntry } from '../../../domain/schema/recordSequence';
import { omitSequenceFields, planRecordSequences } from '../../../domain/schema/recordSequence';
import { DEFAULT_TIME_ZONE } from '../../../domain/schema/i18n/timeZone';
import {
  changedRecordKeys,
  editWindowAllowsDelete,
  editWindowAllowsUpdate,
  resolveEditWindow,
} from '../../../domain/schema/editWindow';
import {
  isRecordLocked,
  parentIdOf,
  parentLockAllowsChange,
  parentRecordLocks,
  readRecordLock,
  recordLockAllowsDelete,
  recordLockAllowsEntry,
  recordLockAllowsUpdate,
  recordLockMessage,
  recordLockUnlockedBy,
  resolveParentRecordLock,
  resolveRecordLock,
} from '../../../domain/schema/recordLock';
import type { RecordLockWriter, ResolvedParentRecordLock } from '../../../domain/schema/recordLock';
import {
  crossRootReference,
  deriveVisibilityRoot,
  readerSeesRecordThrough,
  resolveMemberVisibility,
  sameRootReferences,
  VISIBILITY_ROOT_FIELD,
  visibilityLookupOf,
  visibilityRootOf,
} from '../../../domain/schema/memberVisibility';
import type { VisibilityRootLoader } from '../../../domain/schema/memberVisibility';
import { RecordKeyTakenError, RecordStateChangedError } from '../../../domain/repositories/IWorkflowMutationRepository';
import type { RecordKeyMutation, RecordKeyReservation, RecordStateGuard } from '../../../domain/repositories/IWorkflowMutationRepository';
import { collectionPermissionId } from '../../../domain/schema/access/permission';
import { grants } from '../../../domain/schema/access/memberPermissions';
import type { SchemaContext } from '../../../domain/schema/pathResolver';

const WORKFLOW_ACTOR = 'workflow-engine';

/**
 * A automação que está gravando, como a trava por estado a reconhece (#124). Só a execução de uma
 * automação tem id de definição: o agente, a importação, o portal e o Script avulso chegam com ele vazio,
 * e nenhum deles grava por cima da trava.
 */
const lockWriterOf = (context: WorkflowContext): RecordLockWriter | null =>
  context.execution.workflowDefinitionId
    ? {
      workflowId: context.execution.workflowDefinitionId,
      pluginId: context.execution.source?.pluginId ?? null,
      templateId: context.execution.source?.templateId ?? null,
    }
    : null;

const RECORD_LOCK_UPDATE_REFUSED = '@core.automation/mutation.upsert.record-locked';
const RECORD_LOCK_DELETE_REFUSED = '@core.automation/mutation.remove.record-locked';
const RECORD_LOCK_ENTRY_REFUSED = '@core.automation/mutation.upsert.record-lock-entry';
const PARENT_LOCK_UPSERT_REFUSED = '@core.automation/mutation.upsert.parent-locked';
const PARENT_LOCK_REMOVE_REFUSED = '@core.automation/mutation.remove.parent-locked';

/**
 * A pergunta da trava que vem do pai (#124): o pai que `record` aponta está travado? A declaração
 * malformada do filho trava sempre, como na regra.
 */
const parentLocksRecord = async (
  tenantId: string,
  deps: WorkflowMutationDeps,
  resolved: ResolvedParentRecordLock,
  record: Record<string, unknown>,
): Promise<boolean> => {
  if (resolved.lock.malformed) return true;
  const parentId = parentIdOf(record, resolved.parent?.field);
  if (!resolved.parent || !parentId || !resolved.parentLock) return false;
  return parentRecordLocks(resolved.parentLock, await deps.mutationRepository.getById(tenantId, resolved.parent.collection, parentId));
};

/** A saída do pai vale para os filhos: quem atravessa a trava da fatura mexe nas linhas dela. */
const parentLockUnlockedBy = (resolved: ResolvedParentRecordLock, context: WorkflowContext): boolean => {
  const parentLock = readRecordLock(resolved.parentLock);
  return !!parentLock && recordLockUnlockedBy(parentLock, lockWriterOf(context));
};

interface WriteAuthor {
  by: string;
  name: string | null;
  photoURL: string | null;
  via: RecordWriteVia;
  verified?: PortalVerifiedIdentity | null;
}

/**
 * Quem responde pela gravação — e portanto a AUTORIA que a auditoria e a listagem mostram.
 *
 * Vem do CONTEXTO, e não de uma opção de quem chama: o passo "Gravar Registro", o `upsert` do Script e
 * o `create_record` do agente gravam todos pela mesma regra. Com uma pessoa por trás (um botão, o
 * agente em nome do dono do token), o autor é o uid dela — o único valor que a auditoria resolve em
 * nome — e o nome e a foto saem da mesma regra do formulário. Sem pessoa, o autor é o motor.
 *
 * O nome do motor é `null`, não ausente: numa atualização, o merge deixaria o `updatedByName` da
 * pessoa anterior ao lado de `updatedBy: 'workflow-engine'`, e a auditoria atribuiria a ela uma
 * alteração que a automação fez.
 */
const authorOf = (context: WorkflowContext): WriteAuthor =>
  context.actor
    ? {
      by: context.actor.userId,
      name: context.actor.name,
      photoURL: context.actor.photoURL,
      via: context.actor.via,
      ...(context.actor.via === 'portal' ? { verified: context.actor.verified ?? null } : {}),
    }
    : { by: WORKFLOW_ACTOR, name: null, photoURL: null, via: 'automation' };

/**
 * A gravação PELO PORTAL diz também o que o convidado provou — `null` para quem entrou pelo link de
 * e-mail, e é por isso que o `null` é gravado: a prova da gravação anterior não pode ficar atribuída a
 * esta. As outras portas não tocam o campo: ele fala da última gravação feita pelo portal.
 */
const updateStamp = (author: WriteAuthor): Record<string, unknown> => ({
  updatedBy: author.by,
  updatedByName: author.name,
  updatedByPhotoURL: author.photoURL,
  [RECORD_UPDATED_VIA_FIELD]: author.via,
  ...(author.verified !== undefined ? { [RECORD_PORTAL_VERIFIED_FIELD]: author.verified } : {}),
});

/** Um registro NOVO não tem nome anterior a apagar: os `null` do motor simplesmente não entram. */
const createStamp = (author: WriteAuthor): Record<string, unknown> => Object.fromEntries(
  Object.entries({
    createdBy: author.by,
    createdByName: author.name,
    createdByPhotoURL: author.photoURL,
    [RECORD_CREATED_VIA_FIELD]: author.via,
    ...updateStamp(author),
  }).filter(([, value]) => value !== null),
);

export interface WorkflowMutationDeps {
  mutationRepository: IWorkflowMutationRepository;
  screenProvider: IScreenDefinitionProvider;
}

export interface UpsertOptions {
  // Quando true, campos não graváveis do objeto (reservados do sistema, denormalizados de
  // referência, inexistentes) são silenciosamente descartados em vez de invalidar a gravação.
  // Usado pelo Step "Gravar Registro", que recebe um objeto inteiro (ex.: um registro já
  // existente) e não deve falhar por ele carregar campos que o sistema gerencia.
  ignoreUnwritableFields?: boolean;
  /**
   * Só ALTERA: com `id` de um registro que não existe, recusa em vez de criar. Quem já decidiu que o
   * registro existe (a alteração pelo portal, que conferiu dono e condição sobre ele) não pode, por um
   * registro apagado no meio do caminho, fazer nascer outro só com os campos que mandou.
   */
  updateOnly?: boolean;
  /**
   * Sem `id`, procura o registro pela chave `primary` da coleção: achado, ALTERA; não achado, cria. É o
   * que torna a mesma gravação repetível — a importação reprocessada não duplica. A chave é calculada
   * sobre o valor já FORMATADO pelas regras do campo, o mesmo que a reserva guardou. Coleção sem chave
   * `primary`, ou linha sem o valor dela, segue o caminho de sempre.
   */
  matchPrimaryKey?: boolean;
  /**
   * Confere TUDO o que a gravação conferiria — campos, regras, chaves (inclusive a ocupada por outro
   * registro), janela de edição, permissão — e não grava nada. A sequência não é atribuída: o número
   * só existe quando o registro existe.
   */
  dryRun?: boolean;
  /**
   * Cobra do ator `<coleção>.create` ou `<coleção>.update`, conforme o que a gravação VAI fazer — o que
   * só se sabe depois de achar (ou não) o registro. Sem ator, recusa: a porta que pede isto responde
   * por uma pessoa.
   */
  requireCollectionPermission?: boolean;
  /**
   * Cobra o `required` dos campos sobre o registro INTEIRO (o gravado mais o que chega) — a mesma conta
   * do formulário. Fora disto o `upsert` não o cobra, de propósito: a automação grava o que o fluxo
   * decidiu, às vezes em etapas. Não vale para o número sequencial (atribuído depois), nem para o campo
   * agregado ou derivado, que ninguém escreve.
   */
  enforceRequired?: boolean;
  /**
   * Na CRIAÇÃO, o campo que o pedido não traz nasce com o `defaultValue` declarado, como no formulário
   * (`seedFieldDefaults`). Pedem o portal, a semente de extensão, o `create_record` do agente e a
   * importação — quem cria em nome de uma pessoa. Fora disto o `upsert` grava só o que recebeu — de
   * propósito: a automação e o Script que sempre gravaram sem o padrão não passam a gravá-lo. Alterar
   * não semeia nada.
   */
  seedDefaults?: boolean;
  /**
   * A gravação fica presa a UM registro-pai: o campo recebe o id antes de tudo — formatação, chaves,
   * casamento pela `primary` —, e o registro achado que não aponta para esse pai (outro pai, ou nenhum)
   * é recusado em vez de alterado. Sem isto, uma chave que não inclui o pai moveria em silêncio o
   * registro de outro pai para este. Quem pede é a importação feita na aba do pai.
   */
  lockedTo?: { fieldKey: string; recordId: string };
  /**
   * A gravação é a SEMENTE de uma extensão (`screens[].seed`): só cria, nunca altera, e carimba
   * `createdVia: 'extension-seed'` com a extensão como autora — o que a tira do `.saved` e da linha de
   * auditoria por registro (`isRecordSeedWrite`). É uma opção, e não o contexto, porque a semente não
   * tem pessoa nem automação por trás: quem responde por ela é o pacote. As regras, as chaves e a
   * sequência valem como em qualquer criação.
   */
  seed?: boolean;
}

const pointsTo = (value: unknown, recordId: string): boolean =>
  Array.isArray(value) ? value.includes(recordId) : value === recordId;

interface WritableLeavesOutcome {
  spec: UpsertSpec;
  discarded: DescribableIssue[];
}

const keepWritableLeaves = (
  spec: UpsertSpec,
  ctx: ReturnType<typeof createSchemaContext>,
): WritableLeavesOutcome => {
  const data: Record<string, unknown> = {};
  const discarded: DescribableIssue[] = [];
  for (const leaf of flattenDataLeaves(spec.data)) {
    const issue = validateWritablePath(ctx, spec.table, leaf.path);
    if (issue) {
      // O motivo sobe como REFERÊNCIA, não colado numa frase: é o que permite ao aviso dizer na
      // tela POR QUE o campo não entrou, em vez de mostrar a chave crua no meio do texto.
      discarded.push({ label: leaf.path, error: issue.error, errorParams: issue.errorParams });
      continue;
    }
    setValueAtPath(data, leaf.path, leaf.value);
  }
  return { spec: { ...spec, data }, discarded };
};

export interface UpsertResult {
  id: string;
  created: boolean;
  record: Record<string, unknown>;
}

export interface RemoveResult {
  id: string;
  removed: boolean;
}

export type WorkflowMutationOutcome<T> =
  | { ok: true; value: T }
  /** `error` é uma REFERÊNCIA de mensagem; `errorParams` traz o que a frase interpola. */
  | { ok: false; error: string; errorParams?: Record<string, string> };

const buildFieldPayload = (
  spec: UpsertSpec,
  resolved: ResolvedWritableTable,
  ctx: ReturnType<typeof createSchemaContext>,
): Record<string, unknown> => {
  const payload: Record<string, unknown> = {};
  for (const leaf of flattenDataLeaves(spec.data)) {
    const type = resolved.kind === 'lookup' ? undefined : resolveLeafType(ctx, resolved.root, leaf.path);
    setValueAtPath(payload, leaf.path, coerceWriteValue(type, leaf.value));
  }
  return payload;
};

/**
 * O registro que a chave `primary` endereça, pelo valor que a linha traz. A primeira passada das regras
 * serve só para FORMATAR a chave (a reserva guarda o valor formatado); o que ela recusa não importa aqui —
 * a passada de verdade, sobre o registro achado, é a que responde.
 */
const findByPrimaryKey = async (
  ctx: SchemaContext,
  table: string,
  collection: string,
  data: Record<string, unknown>,
  tenantId: string,
  deps: WorkflowMutationDeps,
  ambient: <T>(run: () => T) => T,
): Promise<string | null> => {
  const primary = resolveRecordKeys(ctx, collection).find((key) => key.kind === 'primary');
  if (!primary) return null;
  const formatted = ambient(() => formatAndValidateRecord(ctx, table, data)).data;
  const [entry] = planRecordKeys([primary], formatted, collection, ctx.fieldRulePresets).entries;
  if (!entry) return null;
  return (await deps.mutationRepository.findKeyHolders(tenantId, [entry.keyId])).get(entry.keyId) ?? null;
};

/** As raízes de uma tela que herda, lidas pelo repositório de gravação — a mesma leitura do registro. */
const rootLoaderOf = (tenantId: string, deps: WorkflowMutationDeps): VisibilityRootLoader =>
  async (rootCollection, ids) => new Map(await Promise.all(ids.map(async (id) =>
    [id, await deps.mutationRepository.getById(tenantId, rootCollection, id)] as const)));

/** O `visibilityRoot` gravado num registro — o que a cadeia copia e a conferência de mesma raiz compara. */
const storedRootOf = (record: Record<string, unknown> | null): string | null => {
  const value = record?.[VISIBILITY_ROOT_FIELD];
  return typeof value === 'string' && value !== '' ? value : null;
};

/** O rótulo do campo, como `missingRequiredField` o devolve — o catálogo resolve o parâmetro. */
const fieldLabel = (ctx: SchemaContext, collection: string, key: string): string => {
  const field = (resolveEntity(ctx, collection)?.fields ?? []).find((spec) => spec.key === key);
  return field ? (field.label || field.key) : key;
};

const missingRequiredField = (
  ctx: SchemaContext,
  table: string,
  collection: string,
  record: Record<string, unknown>,
  numbered: readonly { key: string }[],
): string | null => {
  const skipped = new Set([...collectDerivedFieldKeys(ctx, table), ...numbered.map((entry) => entry.key)]);
  const field = (resolveEntity(ctx, collection)?.fields ?? []).find((spec) =>
    spec.required && !spec.aggregation && !skipped.has(spec.key) && isEmptyRuleValue(record[spec.key]));
  return field ? (field.label || field.key) : null;
};

export async function runWorkflowUpsert(
  spec: UpsertSpec,
  context: WorkflowContext,
  deps: WorkflowMutationDeps,
  options: UpsertOptions = {},
): Promise<WorkflowMutationOutcome<UpsertResult>> {
  const tenantId = context.execution.tenantId;
  const ctx = await deps.screenProvider.getSchemaContext(tenantId);
  const author: WriteAuthor = options.seed
    ? { by: RECORD_SEED_AUTHOR, name: null, photoURL: null, via: RECORD_SEED_VIA }
    : authorOf(context);

  let effectiveSpec: UpsertSpec = options.lockedTo
    ? { ...spec, data: { ...spec.data, [options.lockedTo.fieldKey]: options.lockedTo.recordId } }
    : spec;
  if (options.ignoreUnwritableFields) {
    const kept = keepWritableLeaves(spec, ctx);
    effectiveSpec = kept.spec;
    if (kept.discarded.length > 0) {
      context.logger.warn('@core.automation/mutation.upsert.unwritable-ignored', {
        table: spec.table,
        count: String(kept.discarded.length),
        ...ruleIssueParams(kept.discarded),
      });
    }
  }

  const issues = validateUpsertSpec(effectiveSpec, ctx);
  if (issues.length > 0) {
    return {
      ok: false,
      error: '@core.automation/mutation.upsert.invalid',
      errorParams: ruleIssueParams(
        issues.map((issue) => ({ label: issue.field, error: issue.error, errorParams: issue.errorParams })),
      ),
    };
  }

  const resolved = resolveWritableTable(effectiveSpec.table, ctx);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }
  const target = resolved.value;
  const collection = target.physicalCollection;

  const calendars = await businessCalendarsFor(
    context.services,
    tenantId,
    tableMentionsBusinessDays(ctx, effectiveSpec.table),
  );
  const ambient = <T>(run: () => T): T =>
    withAmbientBusinessCalendars(calendars, () => withAmbientTimeZone(context.services.timeZone, run));

  // O registro existente é lido ANTES das regras: ele é a base do escopo dos campos computados,
  // sem a qual um update parcial recalcularia com as dependências ausentes do payload.
  let id = effectiveSpec.id?.trim();
  let existing = id ? await deps.mutationRepository.getById(tenantId, collection, id) : null;
  if (!id && options.matchPrimaryKey) {
    // A reserva sem registro vivo atrás (resto de uma gravação interrompida) não endereça nada: a
    // linha cria, e a reserva ocupada a recusa como a qualquer outra gravação.
    const holder = await findByPrimaryKey(ctx, effectiveSpec.table, collection, effectiveSpec.data, tenantId, deps, ambient);
    existing = holder ? await deps.mutationRepository.getById(tenantId, collection, holder) : null;
    if (existing) id = holder ?? undefined;
  }
  if (options.updateOnly && !existing) {
    return { ok: false, error: '@core.automation/mutation.upsert.not-found' };
  }
  // A semente nunca altera: o registro que já está lá é do escritório, mesmo que tenha nascido dela.
  if (options.seed && (id || existing)) {
    return { ok: false, error: '@core.automation/mutation.upsert.seed-create-only' };
  }
  // A pessoa por quem se grava (o agente) não altera o registro que não vê (`memberVisibility`) — como
  // na regra do Firestore. A recusa é a de quem não existe; criar continua livre, e pode nomear outra
  // pessoa. A automação não tem leitor e grava como sempre.
  if (existing && !(await readerSeesRecordThrough(visibilityLookupOf(ctx), collection, context.reader, existing, rootLoaderOf(tenantId, deps), id))) {
    return { ok: false, error: '@core.records/record.not-found' };
  }
  if (existing && options.lockedTo && !pointsTo(existing[options.lockedTo.fieldKey], options.lockedTo.recordId)) {
    return { ok: false, error: '@core.automation/mutation.upsert.outside-parent' };
  }
  if (options.requireCollectionPermission) {
    const permission = collectionPermissionId(collection, existing ? 'update' : 'create');
    if (!grants(context.actor?.permissions ?? [], permission)) {
      return { ok: false, error: '@core.access/permission.denied', errorParams: { permission } };
    }
  }

  // Semeado ANTES das regras: o padrão passa pela coerção, pela máscara e pela validação como o valor
  // digitado, e o `compute` que depende dele o enxerga.
  const incoming = options.seedDefaults && !existing
    ? seedFieldDefaults(ctx, effectiveSpec.table, effectiveSpec.data)
    : effectiveSpec.data;
  const ruled = ambient(() =>
    formatAndValidateRecord(ctx, effectiveSpec.table, incoming, {
      baseline: existing ?? undefined,
    }),
  );
  if (ruled.issues.length > 0) {
    return {
      ok: false,
      error: '@core.automation/mutation.upsert.invalid',
      errorParams: ruleIssueParams(ruled.issues),
    };
  }
  const ruledSpec: UpsertSpec = { ...effectiveSpec, data: ruled.data };

  // O número sequencial nunca vem de quem grava: `validateUpsertSpec` já recusou o campo, e um
  // `compute` que o produzisse também não passa daqui. Ele é atribuído abaixo, só na criação.
  const numbered = resolveRecordSequences(ctx, collection);
  const fieldPayload = omitSequenceFields(buildFieldPayload(ruledSpec, target, ctx), numbered);

  // A raiz da visibilidade herdada (#66) sai do PRÓPRIO registro — a referência à raiz, ou, na cadeia
  // (#71), o carimbo da fonte imediata —, nunca de quem grava: a automação sem pessoa, o agente, o
  // portal e a semente chegam ao mesmo carimbo. Criar sem raiz é recusado; alterar só recusa quando mexe
  // na referência. Ao alterar, o carimbo vai sempre que difere do gravado — é também o que acerta o
  // registro antigo que o backfill ainda não alcançou.
  const visibility = resolveMemberVisibility(ctx, collection);
  const visibilityRoot = visibilityRootOf(visibility);
  const creating = !(id && existing);
  const touchesRoot = visibilityRoot !== null && visibilityRoot.field in fieldPayload;
  const root = await deriveVisibilityRoot(visibility, { ...(existing ?? {}), ...fieldPayload }, async (source, sourceId) =>
    storedRootOf(await deps.mutationRepository.getById(tenantId, source, sourceId)));
  if (root === null && (creating || touchesRoot)) {
    return {
      ok: false,
      error: '@core.automation/mutation.upsert.visibility-root-required',
      errorParams: { field: fieldLabel(ctx, collection, visibilityRoot?.field ?? '') },
    };
  }
  const stamp = typeof root === 'string' ? { [VISIBILITY_ROOT_FIELD]: root } : null;
  const restamps = !!stamp && (creating || existing?.[VISIBILITY_ROOT_FIELD] !== root);
  // A pessoa por quem se grava (o agente) não põe o registro numa raiz que ela não vê — a regra do
  // Firestore recusa o mesmo ao formulário. A resposta não conta se a raiz existe.
  if (restamps && stamp && context.reader
    && !(await readerSeesRecordThrough(visibilityLookupOf(ctx), collection, context.reader, stamp, rootLoaderOf(tenantId, deps)))) {
    return {
      ok: false,
      error: '@core.automation/mutation.upsert.visibility-root-unseen',
      errorParams: { field: fieldLabel(ctx, collection, visibilityRoot?.field ?? '') },
    };
  }
  // A integridade de mesma raiz (#71): o campo tocado que aponta outra coleção da MESMA raiz tem de
  // apontar para dentro dela. Vale também para a automação — é dado misturado, não sigilo.
  if (typeof root === 'string') {
    const crossing = await crossRootReference(
      sameRootReferences(visibilityLookupOf(ctx), collection, resolveEntity(ctx, collection)?.fields ?? []),
      fieldPayload,
      root,
      async (target, ids) => new Map(await Promise.all(ids.map(async (targetId) =>
        [targetId, storedRootOf(await deps.mutationRepository.getById(tenantId, target, targetId))] as const))),
      id ? { collection, id } : undefined,
    );
    if (crossing) {
      return {
        ok: false,
        error: '@core.automation/mutation.upsert.visibility-cross-root',
        errorParams: { field: fieldLabel(ctx, collection, crossing) },
      };
    }
  }
  const payload = restamps && stamp ? { ...fieldPayload, ...stamp } : fieldPayload;

  // A janela de edição é conferida AQUI, e não em cada porta: o passo "Gravar Registro", o `upsert`
  // do Script, o agente e o portal passam todos por este ponto. O Admin SDK ignora o
  // `firestore.rules`, então a regra que a tela declara só vale do lado do servidor se valer aqui.
  // Quem não passa por aqui — o recálculo de agregados, a adoção de chave — não é gravação de negócio,
  // e de propósito não é barrado.
  const editWindow = resolveEditWindow(ctx, collection);
  if (editWindow && existing) {
    const allowed = editWindowAllowsUpdate(editWindow.spec, existing.createdAt, new Date(), {
      // Sobre os CAMPOS, sem o carimbo da raiz: acertar o carimbo de um registro antigo não é editá-lo.
      changedKeys: changedRecordKeys(existing, fieldPayload),
      memberWritableFields: editWindow.memberWritableFields,
    });
    if (!allowed) {
      return {
        ok: false,
        error: '@core.automation/mutation.upsert.edit-window-closed',
        errorParams: { minutes: String(editWindow.spec.minutes) },
      };
    }
  }

  // A trava por estado (#124) é conferida no mesmo ponto, e pelo estado GRAVADO: a gravação que leva o
  // registro para o estado travado passa, e a que muda o registro já travado só passa pelas automações
  // que a tela declara (`unlockedBy`). Se ele não estava travado na leitura, a gravação confere de novo
  // DENTRO da transação (`guard`): outra automação pode tê-lo lançado nesse meio-tempo.
  const recordLock = resolveRecordLock(ctx, collection);
  const unlocks = !!recordLock && !!existing && recordLockUnlockedBy(recordLock.lock, lockWriterOf(context));
  if (recordLock && existing && !unlocks && !recordLockAllowsUpdate(recordLock.lock, existing, {
    changedKeys: changedRecordKeys(existing, fieldPayload),
    memberWritableFields: recordLock.memberWritableFields,
  })) {
    return { ok: false, error: recordLockMessage(recordLock.lock, RECORD_LOCK_UPDATE_REFUSED) };
  }
  // Com `enteredBy`, pôr o registro no estado travado — criá-lo nele ou levá-lo até lá — é das automações
  // nomeadas. A semente da extensão passa: quem declara a trava é quem declara a semente, e o registro
  // que ela traz já lançado é dado de exemplo, não um lançamento que pulou a conferência.
  if (recordLock && !options.seed
    && !recordLockAllowsEntry(recordLock.lock, existing, { ...(existing ?? {}), ...fieldPayload }, lockWriterOf(context))) {
    return { ok: false, error: RECORD_LOCK_ENTRY_REFUSED };
  }
  // A trava que vem do pai (#124): com o pai travado, nem criar filho sob ele, nem alterá-lo fora do que
  // a declaração deixa; mudar o filho de pai pergunta pelos dois. A semente passa, pela razão da entrada.
  const parentLock = resolveParentRecordLock(ctx, collection);
  if (parentLock && !options.seed && !parentLockUnlockedBy(parentLock, context)) {
    const next = { ...(existing ?? {}), ...fieldPayload };
    const exempt = !!existing && parentLockAllowsChange(parentLock.lock, {
      changedKeys: changedRecordKeys(existing, fieldPayload),
      memberWritableFields: parentLock.memberWritableFields,
    });
    const moves = !existing || parentIdOf(next, parentLock.parent?.field) !== parentIdOf(existing, parentLock.parent?.field);
    if ((existing && !exempt && await parentLocksRecord(tenantId, deps, parentLock, existing))
      || (moves && await parentLocksRecord(tenantId, deps, parentLock, next))) {
      return { ok: false, error: parentLock.lock.message ?? PARENT_LOCK_UPSERT_REFUSED };
    }
  }
  const stateGuard: RecordStateGuard | undefined = recordLock && existing && !unlocks && !isRecordLocked(recordLock.lock, existing)
    ? { field: recordLock.lock.spec.field, lockedValues: recordLock.lock.spec.in }
    : undefined;

  // A automação passa pelo MESMO planejamento do formulário, e sobre o registro inteiro: uma chave
  // composta cujo upsert toca um campo só continua sendo a mesma chave. Sem isto, o caminho do
  // backend furaria a chave que o front respeita — e uma unicidade que um dos dois caminhos ignora
  // não é unicidade.
  const declaredKeys = resolveRecordKeys(ctx, collection);
  let keyMutation: RecordKeyMutation | undefined;
  let keyRefs: Record<string, string> | undefined;
  if (declaredKeys.length > 0) {
    const merged = { ...(existing ?? {}), ...payload };
    const plan = planRecordKeys(declaredKeys, merged, collection, ctx.fieldRulePresets, existing);
    if (plan.gaps.length > 0) {
      return {
        ok: false,
        error: '@core.automation/mutation.upsert.key-required',
        errorParams: {
          key: plan.gaps[0].name,
          fields: plan.gaps.map((gap) => gap.fields.join(', ')).join('; '),
        },
      };
    }
    const diff = diffRecordKeys(plan, storedRecordKeyRefs(existing));
    keyMutation = {
      create: diff.create.map((entry) => ({
        keyId: entry.keyId,
        keyName: entry.name,
        values: entry.values,
        ...(entry.message ? { message: entry.message } : {}),
      })),
      release: diff.release,
    };
    keyRefs = diff.refs;
  }
  const withKeys = keyRefs === undefined ? payload : { ...payload, [RECORD_KEY_REFS_FIELD]: keyRefs };

  // A sequência é planejada aqui e ATRIBUÍDA na transação do repositório, junto com o registro: só
  // ali o contador é lido e avançado sem que outra criação passe no meio.
  let sequences: RecordSequenceEntry[] = [];
  if (!(id && existing) && numbered.length > 0) {
    const numbering = planRecordSequences(
      numbered,
      payload,
      collection,
      context.services.now(),
      context.services.timeZone ?? DEFAULT_TIME_ZONE,
    );
    if (numbering.gaps.length > 0) {
      return {
        ok: false,
        error: '@core.automation/mutation.upsert.sequence-parent-required',
        errorParams: { field: numbering.gaps[0].field, parent: numbering.gaps[0].parentField },
      };
    }
    sequences = numbering.entries;
  }

  if (options.enforceRequired) {
    const missing = missingRequiredField(ctx, effectiveSpec.table, collection, { ...(existing ?? {}), ...payload }, numbered);
    if (missing) {
      // O RÓTULO, e não a chave: referência ou texto do escritório, o catálogo resolve o parâmetro.
      return { ok: false, error: '@core.automation/mutation.upsert.required', errorParams: { field: missing } };
    }
  }

  if (options.dryRun) {
    // A reserva que a gravação tentaria criar, já de OUTRO registro, é a recusa que o `tx.create` daria.
    const taken = await takenKeyReservation(deps, tenantId, keyMutation, id);
    if (taken) return keyConflict(taken);
    const updating = Boolean(id && existing);
    return {
      ok: true,
      value: { id: updating ? (id as string) : '', created: !updating, record: { ...(existing ?? {}), ...withKeys } },
    };
  }

  let created: boolean;
  let finalId: string;
  try {
    if (id && existing) {
      await deps.mutationRepository.update(
        tenantId,
        collection,
        id,
        { ...withKeys, ...updateStamp(author) },
        keyMutation,
        stateGuard,
      );
      created = false;
      finalId = id;
    } else {
      finalId = await deps.mutationRepository.create(
        tenantId,
        collection,
        { ...withKeys, ...createStamp(author) },
        id,
        keyMutation,
        sequences,
      );
      created = true;
    }
  } catch (error) {
    if (error instanceof RecordStateChangedError && recordLock) {
      return { ok: false, error: recordLockMessage(recordLock.lock, RECORD_LOCK_UPDATE_REFUSED) };
    }
    if (error instanceof RecordKeyTakenError) {
      // A transação recusada não diz QUAL reserva já existia — o repositório nomeia a primeira. Com
      // mais de uma chave, a mensagem declarada seria a da chave errada; a leitura só no caminho de
      // falha é o que a acerta, como `describeDenial` faz no escritório.
      const taken = await takenKeyReservation(deps, tenantId, keyMutation, id)
        ?? keyMutation?.create.find((entry) => entry.keyName === error.keyName)
        ?? { keyId: '', keyName: error.keyName, values: error.values };
      return keyConflict(taken);
    }
    throw error;
  }

  const stored = await deps.mutationRepository.getById(tenantId, collection, finalId);
  return { ok: true, value: { id: finalId, created, record: { id: finalId, ...(stored ?? {}) } } };
}

/**
 * A recusa de chave diz o que a CHAVE declarou (`keys[].message`), quando declarou — o mesmo texto que o
 * formulário do escritório mostra. Sem isso o convidado do portal lia o nome técnico da chave e o valor
 * normalizado, e a declaração valia num caminho de gravação e não no outro.
 */
const keyConflict = (taken: RecordKeyReservation): { ok: false; error: string; errorParams: Record<string, string> } => ({
  ok: false,
  error: taken.message ?? '@core.automation/mutation.upsert.key-conflict',
  errorParams: { key: taken.keyName, value: taken.values.join(' + ') },
});

/** A reserva que a gravação pediria e que já pertence a OUTRO registro. */
const takenKeyReservation = async (
  deps: WorkflowMutationDeps,
  tenantId: string,
  keyMutation: RecordKeyMutation | undefined,
  id: string | undefined,
): Promise<RecordKeyReservation | undefined> => {
  const wanted = keyMutation?.create ?? [];
  if (wanted.length === 0) return undefined;
  const holders = await deps.mutationRepository.findKeyHolders(tenantId, wanted.map((entry) => entry.keyId));
  return wanted.find((entry) => {
    const holder = holders.get(entry.keyId);
    return holder !== undefined && holder !== id;
  });
};

export async function runWorkflowRemove(
  spec: RemoveSpec,
  context: WorkflowContext,
  deps: WorkflowMutationDeps,
): Promise<WorkflowMutationOutcome<RemoveResult>> {
  const tenantId = context.execution.tenantId;
  const ctx = await deps.screenProvider.getSchemaContext(tenantId);

  const issues = validateRemoveSpec(spec, ctx);
  if (issues.length > 0) {
    return {
      ok: false,
      error: '@core.automation/mutation.remove.invalid',
      errorParams: ruleIssueParams(
        issues.map((issue) => ({ label: issue.field, error: issue.error, errorParams: issue.errorParams })),
      ),
    };
  }

  const resolved = resolveWritableTable(spec.table, ctx);
  if (!resolved.ok) {
    return { ok: false, error: resolved.error };
  }
  const target = resolved.value;
  const collection = target.physicalCollection;
  const id = spec.id.trim();

  const existing = await deps.mutationRepository.getById(tenantId, collection, id);
  // O registro que o leitor não vê é, para ele, o que não existe: nada é removido, e a resposta é a
  // mesma de um id que não está lá.
  if (!existing || !(await readerSeesRecordThrough(visibilityLookupOf(ctx), collection, context.reader, existing, rootLoaderOf(tenantId, deps), id))) {
    return { ok: true, value: { id, removed: false } };
  }
  // Antes da cascata: a exclusão do backend apaga anotações e documentos ANTES do registro, e
  // recusar depois deixaria a prova sem os anexos dela.
  const editWindow = resolveEditWindow(ctx, collection);
  if (editWindow && !editWindowAllowsDelete(editWindow.spec, existing.createdAt, new Date())) {
    return {
      ok: false,
      error: '@core.automation/mutation.remove.edit-window-closed',
      errorParams: { minutes: String(editWindow.spec.minutes) },
    };
  }
  // A trava por estado recusa pelo mesmo motivo, e no mesmo lugar: antes da cascata.
  const recordLock = resolveRecordLock(ctx, collection);
  if (recordLock && !recordLockUnlockedBy(recordLock.lock, lockWriterOf(context))
    && !recordLockAllowsDelete(recordLock.lock, existing)) {
    return { ok: false, error: recordLockMessage(recordLock.lock, RECORD_LOCK_DELETE_REFUSED) };
  }
  const parentLock = resolveParentRecordLock(ctx, collection);
  if (parentLock && !parentLockUnlockedBy(parentLock, context) && await parentLocksRecord(tenantId, deps, parentLock, existing)) {
    return { ok: false, error: parentLock.lock.message ?? PARENT_LOCK_REMOVE_REFUSED };
  }
  // As reservas saem no mesmo gesto do registro — e são achadas pelo que o REGISTRO cita, nunca
  // recomputadas: uma reserva feita sob a declaração anterior só existe em `keyRefs`.
  await deps.mutationRepository.delete(
    tenantId,
    collection,
    id,
    Object.values(storedRecordKeyRefs(existing)),
  );
  return { ok: true, value: { id, removed: true } };
}

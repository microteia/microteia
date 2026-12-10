// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/recordLock.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * TRAVA POR ESTADO — o registro que, num estado declarado, só muda pelo gesto que a tela prevê (#124).
 *
 * Uma fatura lançada, um pedido confirmado, uma nota assinada: o registro vira FINAL por um gesto, e
 * dali em diante só muda pelo estorno, pelo cancelamento ou pela reabertura que o negócio define. A
 * `editWindow` congela por TEMPO; esta trava congela pelo ESTADO GRAVADO do próprio registro.
 *
 * A declaração é da TELA (`ScreenDefinition.lock`) e vale nas mesmas três pontas da janela de edição:
 *
 * 1. o formulário mostra o registro somente leitura, sem Excluir (com `delete: true`) e sem Clonar (com
 *    `clone: false`);
 * 2. os caminhos de gravação — o repositório do front e `runWorkflowUpsert`/`runWorkflowRemove`, por
 *    onde passam automação, Script, agente (MCP), importação e portal — recusam;
 * 3. o `firestore.rules` recusa o `update` (e o `delete`) do cliente sobre o registro travado. É a que
 *    alcança quem grava direto no banco.
 *
 * A condição é ESTRUTURADA (`field` + `in`), e não uma expressão, porque a regra do Firestore não avalia
 * texto: uma trava que só o servidor entendesse deixaria passar justamente a gravação direta.
 *
 * A saída é declarada: as automações em `unlockedBy` gravam por cima da trava — inclusive o campo que a
 * libera. A ENTRADA também pode ser: com `enteredBy`, só as automações nomeadas põem o registro no estado
 * travado — o lançamento passa pela conferência que a extensão escreveu, e não por um campo editado à mão. Elas gravam pelo Admin SDK, que a regra não vê; por isso a regra recusa TODO cliente, e só o
 * servidor sabe quem está gravando.
 *
 * As funções daqui são a mesma conta nas duas primeiras pontas, e espelham a terceira — inclusive no que
 * ela faz com a declaração malformada: TRAVA.
 */

import type { SchemaContext } from './screenEntity';
import {
  DELETION_STAMP_FIELDS,
  EDIT_WINDOW_STAMP_FIELDS,
  editWindowAllowsDelete,
  isEditWindowOpen,
  readEditWindow,
} from './editWindow';

/**
 * O kernel a partir do qual `lock` é lido. Um kernel anterior DESCARTA a chave ao materializar a tela,
 * e o registro que a extensão quis travar seguiria editável sem aviso. O pacote que a declara tem de
 * exigir este kernel.
 */
export const RECORD_LOCK_SINCE_KERNEL = '2.164.0';

/**
 * O kernel a partir do qual `lock.enteredBy` é cobrado. Um kernel anterior lê a trava, mas deixa
 * qualquer um pôr o registro no estado travado — o lançamento que a extensão quis restringir.
 */
export const RECORD_LOCK_ENTERED_BY_SINCE_KERNEL = '2.165.0';

/**
 * O kernel a partir do qual `lock: { fromParent: true }` é entendido. Um kernel anterior lê a declaração
 * como trava MALFORMADA — sem `field` nem `in` — e trava todo registro da tela, para sempre.
 */
export const RECORD_LOCK_FROM_PARENT_SINCE_KERNEL = '2.166.0';

/**
 * O kernel a partir do qual as expressões de ação leem `lock` (#130). Um kernel anterior procura um CAMPO
 * chamado `lock`, acha `null`, e a ação escondida no registro travado aparece nele.
 */
export const RECORD_LOCK_STATUS_SINCE_KERNEL = '2.171.0';

/** Os valores que um estado pode ter: o que a regra compara com `in`. */
export type RecordLockValue = string | number | boolean;

export interface RecordLockSpec {
  /** O campo gravado que diz o estado. */
  field: string;
  /** Os valores de `field` em que o registro está travado. */
  in: RecordLockValue[];
  /** Os campos que continuam graváveis com o registro travado (uma observação de pagamento). */
  fields?: string[];
  /** Também recusa a EXCLUSÃO do registro travado. Ausente = excluir segue só a permissão. */
  delete?: boolean;
  /** `false` tira o Clonar do cabeçalho do registro travado. Ausente = o cabeçalho o oferece. */
  clone?: boolean;
  /**
   * As automações que gravam por cima da trava. Num pacote, o `templateId` dele — a instalação o
   * qualifica como `<pluginId>/<templateId>`; numa tela do escritório, o id da automação.
   */
  unlockedBy?: string[];
  /**
   * As automações que PÕEM o registro no estado travado — criando-o nele ou levando-o até ele. Presente,
   * mais ninguém o faz: nem o formulário, nem o agente, nem a importação. Ausente, qualquer gravação
   * permitida pode lançar. Nomeadas como em `unlockedBy`.
   */
  enteredBy?: string[];
  /** O que a pessoa lê quando a gravação é recusada: `@namespace/chave` ou texto do escritório. */
  message?: string;
}

/**
 * O que o servidor grava além dos campos: carimbos de autoria e de origem, e as etiquetas. Etiquetar é
 * classificar, não alterar (#37) — e é o próprio escritório quem classifica um registro final.
 */
export const RECORD_LOCK_EXEMPT_FIELDS: readonly string[] = [...EDIT_WINDOW_STAMP_FIELDS, 'tagIds'];

export type RecordLockIssue =
  | 'shape' | 'field' | 'in' | 'fields' | 'delete' | 'clone' | 'unlocked-by' | 'entered-by' | 'message' | 'from-parent';

/**
 * A trava que vem do PAI: o filho (a linha da fatura) não tem estado próprio, e fica congelado enquanto
 * o registro-pai — pelo `parentEntity`/`parentFieldKey` da tela — estiver travado pela trava DELE. Com o
 * pai travado, ninguém cria filho sob ele, altera o filho (fora `fields`) nem o exclui; a saída é o
 * `unlockedBy` do pai.
 *
 * Exclusiva da forma por estado: `field`, `in`, `delete`, `clone`, `unlockedBy` e `enteredBy` não cabem
 * aqui — o estado, a saída e a entrada são os do pai, e excluir a linha da fatura lançada é mudar a
 * fatura.
 */
export interface ParentRecordLockSpec {
  fromParent: true;
  /** Os campos do filho que continuam graváveis com o pai travado. */
  fields?: string[];
  message?: string;
}

/** As chaves que a forma por estado usa e a do pai não aceita. */
const STATE_ONLY_KEYS = ['field', 'in', 'delete', 'clone', 'unlockedBy', 'enteredBy'] as const;

/** A declaração é a do pai? É a mesma pergunta de `isParentLock` no `firestore.rules`. */
export const isParentLockDeclaration = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
  && (value as Record<string, unknown>).fromParent === true;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isLockValue = (value: unknown): value is RecordLockValue =>
  typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(isNonEmptyString);

/**
 * O defeito de FORMA de uma declaração, ou `null`. Se os campos e as automações existem é o `check` do
 * pacote quem confere — aqui só o que a regra precisa para não travar por engano.
 */
export const recordLockIssue = (value: unknown): RecordLockIssue | null => {
  if (!isPlainObject(value)) return 'shape';
  if (value.fromParent !== undefined) {
    if (value.fromParent !== true || STATE_ONLY_KEYS.some((key) => value[key] !== undefined)) return 'from-parent';
    if (value.fields !== undefined && !isStringList(value.fields)) return 'fields';
    if (value.message !== undefined && !isNonEmptyString(value.message)) return 'message';
    return null;
  }
  if (!isNonEmptyString(value.field)) return 'field';
  if (!Array.isArray(value.in) || value.in.length === 0 || !value.in.every(isLockValue)) return 'in';
  if (value.fields !== undefined && !isStringList(value.fields)) return 'fields';
  if (value.delete !== undefined && typeof value.delete !== 'boolean') return 'delete';
  if (value.clone !== undefined && typeof value.clone !== 'boolean') return 'clone';
  if (value.unlockedBy !== undefined && !isStringList(value.unlockedBy)) return 'unlocked-by';
  if (value.enteredBy !== undefined && (!isStringList(value.enteredBy) || value.enteredBy.length === 0)) return 'entered-by';
  if (value.message !== undefined && !isNonEmptyString(value.message)) return 'message';
  return null;
};

/**
 * A trava como a REGRA a lê. `malformed` é a declaração que a regra não consegue avaliar — e ali o erro
 * nega: o registro está sempre travado, e a exclusão também.
 */
export interface ReadRecordLock {
  spec: RecordLockSpec;
  malformed: boolean;
}

/**
 * A declaração tem a forma que a REGRA consegue avaliar? É a mesma pergunta de `recordLockWellFormed` no
 * `firestore.rules`, e não a do `check` (`recordLockIssue`), que é mais exigente: o servidor nunca pode
 * recusar o que a regra deixaria o cliente gravar, nem o contrário.
 */
const ruleWellFormed = (value: unknown): value is Record<string, unknown> =>
  isPlainObject(value)
  && typeof value.field === 'string'
  && Array.isArray(value.in)
  && (value.fields === undefined || Array.isArray(value.fields))
  && (value.delete === undefined || typeof value.delete === 'boolean');

/**
 * `enteredBy` declarado é o que a REGRA vê: qualquer valor que não seja `null`. Um valor que não é lista
 * restringe a entrada sem nomear ninguém — a regra recusa todo cliente, e o servidor, toda automação.
 */
const enteredByOf = (value: Record<string, unknown>): { enteredBy?: string[] } =>
  value.enteredBy === undefined || value.enteredBy === null
    ? {}
    : { enteredBy: Array.isArray(value.enteredBy) ? value.enteredBy.filter(isNonEmptyString) : [] };

export const readRecordLock = (value: unknown): ReadRecordLock | null => {
  if (value === null || value === undefined) return null;
  // A do pai é outra conta (`readParentRecordLock`): na regra, o ramo dela é outro.
  if (isParentLockDeclaration(value)) return null;
  if (!ruleWellFormed(value)) {
    return {
      spec: { field: '', in: [], delete: true, clone: false, ...(isPlainObject(value) ? enteredByOf(value) : {}) },
      malformed: true,
    };
  }
  // O que a regra não lê, e está malformado, vale como ausente: nenhuma saída, a frase do kernel, o
  // Clonar oferecido.
  const spec: RecordLockSpec = {
    field: value.field as string,
    in: value.in as RecordLockValue[],
    ...(Array.isArray(value.fields) ? { fields: (value.fields as unknown[]).filter((key): key is string => typeof key === 'string') } : {}),
    ...(value.delete === true ? { delete: true } : {}),
    ...(value.clone === false ? { clone: false } : {}),
    ...(isStringList(value.unlockedBy) ? { unlockedBy: value.unlockedBy } : {}),
    ...enteredByOf(value),
    ...(isNonEmptyString(value.message) ? { message: value.message } : {}),
  };
  return { spec, malformed: false };
};

/** O registro GRAVADO está no estado travado? É `resource.data`, nunca o que está sendo gravado. */
export const isRecordLocked = (lock: ReadRecordLock, stored: Record<string, unknown> | null | undefined): boolean => {
  if (lock.malformed) return true;
  if (!stored) return false;
  // O ausente é `null`, como no `resource.data.get(field, null)` da regra.
  const value = stored[lock.spec.field] ?? null;
  return lock.spec.in.some((locked) => locked === value);
};

export interface RecordLockChange {
  /** O que a gravação altera — `changedRecordKeys`. */
  changedKeys: readonly string[];
  /** Os campos que qualquer membro grava (`ScreenDefinition.memberWritableFields`). */
  memberWritableFields?: readonly string[] | null;
}

/**
 * A alteração passa? Fora do estado travado, sempre — inclusive a que LEVA o registro para ele. Dentro,
 * só os campos que a declaração deixa (`fields`), os de membro, os carimbos e as etiquetas, e — com a
 * exclusão livre — o carimbo de quem exclui.
 */
export const recordLockAllowsUpdate = (
  lock: ReadRecordLock,
  stored: Record<string, unknown> | null | undefined,
  change: RecordLockChange,
): boolean => {
  if (!isRecordLocked(lock, stored)) return true;
  if (lock.malformed) return false;
  const writable = new Set([
    ...(lock.spec.fields ?? []),
    ...(change.memberWritableFields ?? []),
    ...RECORD_LOCK_EXEMPT_FIELDS,
  ]);
  if (change.changedKeys.every((key) => writable.has(key))) return true;
  return lock.spec.delete !== true && change.changedKeys.every((key) => DELETION_STAMP_FIELDS.includes(key));
};

export const recordLockAllowsDelete = (lock: ReadRecordLock, stored: Record<string, unknown> | null | undefined): boolean =>
  lock.spec.delete !== true || !isRecordLocked(lock, stored);

/** O cabeçalho oferece Clonar? Só some no registro travado de uma tela que declara `clone: false`. */
export const recordLockAllowsClone = (lock: ReadRecordLock, stored: Record<string, unknown> | null | undefined): boolean =>
  lock.spec.clone !== false || !isRecordLocked(lock, stored);

/** A automação que está gravando, como a instalação a identifica. */
export interface RecordLockWriter {
  /** O id da automação no escritório. */
  workflowId: string;
  /** O pacote que a trouxe e o `templateId` dela no pacote — ausentes numa automação do escritório. */
  pluginId?: string | null;
  templateId?: string | null;
}

/**
 * Esta automação grava por cima da trava? Uma entrada qualificada (`<pluginId>/<templateId>`) casa com a
 * automação de PACOTE pela origem — o id instalado muda de escritório para escritório. Uma entrada sem
 * barra casa com o id da automação, que é como a tela do escritório a nomeia.
 *
 * Quem não é automação (o agente, a importação, o portal, uma pessoa) nunca passa.
 */
const namesWriter = (entries: readonly string[] | undefined, writer: RecordLockWriter | null | undefined): boolean => {
  if (!writer?.workflowId) return false;
  const qualified = writer.pluginId && writer.templateId ? `${writer.pluginId}/${writer.templateId}` : null;
  return (entries ?? []).some((entry) => (entry.includes('/') ? entry === qualified : entry === writer.workflowId));
};

export const recordLockUnlockedBy = (lock: ReadRecordLock, writer: RecordLockWriter | null | undefined): boolean =>
  !lock.malformed && namesWriter(lock.spec.unlockedBy, writer);

/**
 * A gravação pode deixar o registro como `next`? Só pergunta algo quando a tela declara `enteredBy` e a
 * gravação LEVA o registro ao estado travado — criando-o nele, ou mudando o estado de um que não estava.
 * O registro já travado não "entra": o que muda nele é `recordLockAllowsUpdate` quem decide.
 *
 * Espelha `recordLockAllowsEntry` do `firestore.rules`, que recusa todo cliente nesse ponto: só o
 * servidor sabe qual automação está gravando.
 */
export const recordLockAllowsEntry = (
  lock: ReadRecordLock,
  stored: Record<string, unknown> | null | undefined,
  next: Record<string, unknown>,
  writer: RecordLockWriter | null | undefined,
): boolean => {
  if (lock.spec.enteredBy === undefined) return true;
  if (lock.malformed) return false;
  if (stored && isRecordLocked(lock, stored)) return true;
  if (!isRecordLocked(lock, next)) return true;
  return namesWriter(lock.spec.enteredBy, writer);
};

/**
 * A declaração do pacote com as automações QUALIFICADAS pela extensão que a instala. O `templateId` é o
 * endereço estável do pacote; sozinho, casaria com qualquer automação de mesmo id de outra extensão.
 * Entrada já qualificada (de outra extensão) fica como está.
 */
export const qualifyRecordLock = (value: unknown, pluginId: string): unknown => {
  if (!isPlainObject(value)) return value;
  const qualify = (entries: string[]) => entries.map((entry) => (entry.includes('/') ? entry : `${pluginId}/${entry}`));
  return {
    ...value,
    ...(isStringList(value.unlockedBy) ? { unlockedBy: qualify(value.unlockedBy) } : {}),
    ...(isStringList(value.enteredBy) ? { enteredBy: qualify(value.enteredBy) } : {}),
  };
};

/** A trava que vem do pai, como a REGRA a lê. `malformed` (`fields` que não é lista) trava tudo. */
export interface ReadParentRecordLock {
  fields: string[];
  message?: string;
  malformed: boolean;
}

export const readParentRecordLock = (value: unknown): ReadParentRecordLock | null => {
  if (!isParentLockDeclaration(value)) return null;
  const declared = value as Record<string, unknown>;
  return {
    fields: Array.isArray(declared.fields) ? declared.fields.filter((key): key is string => typeof key === 'string') : [],
    ...(isNonEmptyString(declared.message) ? { message: declared.message } : {}),
    malformed: declared.fields !== undefined && !Array.isArray(declared.fields),
  };
};

/**
 * O registro-pai trava os filhos? Pela trava POR ESTADO dele, lida como a regra a lê: sem trava, o pai
 * que também segue o PRÓPRIO pai (só um nível) e o pai que não existe mais não travam; a trava dele
 * malformada trava.
 */
export const parentRecordLocks = (
  parentLockDeclaration: unknown,
  parentStored: Record<string, unknown> | null | undefined,
): boolean => {
  const parentLock = readRecordLock(parentLockDeclaration);
  return !!parentLock && !!parentStored && isRecordLocked(parentLock, parentStored);
};

/** O id do pai como a regra o lê: texto não vazio no `parentFieldKey`; o resto não aponta pai nenhum. */
export const parentIdOf = (record: Record<string, unknown> | null | undefined, parentFieldKey: string | null | undefined): string | null => {
  if (!record || !parentFieldKey) return null;
  const value = record[parentFieldKey];
  return typeof value === 'string' && value !== '' ? value : null;
};

/**
 * A alteração do filho com o pai travado passa? Só os `fields` da declaração, os de membro, os carimbos e
 * as etiquetas. O carimbo de quem exclui NÃO passa: excluir a linha da fatura lançada é mudar a fatura.
 */
export const parentLockAllowsChange = (lock: ReadParentRecordLock, change: RecordLockChange): boolean => {
  if (lock.malformed) return false;
  const writable = new Set([...lock.fields, ...(change.memberWritableFields ?? []), ...RECORD_LOCK_EXEMPT_FIELDS]);
  return change.changedKeys.every((key) => writable.has(key));
};

/** De onde o filho lê o pai: o `parentEntity`/`parentFieldKey` do documento da coleção, o que a regra lê. */
export interface RecordLockParent {
  collection: string;
  field: string;
}

export const recordLockParentOf = (parentEntity: unknown, parentFieldKey: unknown): RecordLockParent | null =>
  typeof parentEntity === 'string' && parentEntity !== '' && typeof parentFieldKey === 'string' && parentFieldKey !== ''
    ? { collection: parentEntity, field: parentFieldKey }
    : null;

export interface ResolvedParentRecordLock {
  lock: ReadParentRecordLock;
  /** `null` na tela sem pai declarado: a declaração não trava nada. */
  parent: RecordLockParent | null;
  /** A declaração do pai, CRUA, como a regra a lê. */
  parentLock: unknown;
  memberWritableFields: readonly string[];
}

export const resolveParentRecordLock = (ctx: SchemaContext, collection: string): ResolvedParentRecordLock | null => {
  const screen = ctx.screens.get(collection);
  const lock = readParentRecordLock(screen?.lock);
  if (!lock) return null;
  const parent = screen?.recordLockParent ?? null;
  return {
    lock,
    parent,
    parentLock: parent ? ctx.screens.get(parent.collection)?.lock ?? null : null,
    memberWritableFields: screen?.memberWritableFields ?? [],
  };
};

export interface ResolvedRecordLock {
  lock: ReadRecordLock;
  memberWritableFields: readonly string[];
}

/**
 * A trava que vale para a COLEÇÃO — a do documento `screenDefinitions/<coleção>`, que é o que a regra
 * lê (`indexScreens` põe ali a declaração desse documento, inclusive com `dataCollection`).
 */
export const resolveRecordLock = (ctx: SchemaContext, collection: string): ResolvedRecordLock | null => {
  const screen = ctx.screens.get(collection);
  const lock = readRecordLock(screen?.lock);
  if (!lock) return null;
  return { lock, memberWritableFields: screen?.memberWritableFields ?? [] };
};

/** A mensagem da recusa: a que a tela declara, ou a do kernel. */
export const recordLockMessage = (lock: ReadRecordLock, fallback: string): string =>
  (!lock.malformed && lock.spec.message) || fallback;

/**
 * De onde vem a trava que o registro tem AGORA: o estado gravado dele, o do registro-pai (`fromParent`) ou
 * o prazo da `editWindow`. Quando mais de uma trava, vale a primeira nesta ordem.
 */
export type RecordLockSource = 'state' | 'parent' | 'window';

/**
 * O registro pode mudar agora? É a resposta ÚNICA que o formulário, o cabeçalho, o cartão, a aba do pai e
 * o portal dão (#130) — e o que as expressões de ação leem como `lock`. O cartão tinha conta própria, e
 * por isso oferecia Excluir na linha da fatura lançada que o formulário já mostrava travada.
 */
export interface RecordLockStatus {
  /** Nenhum cliente altera o registro. */
  locked: boolean;
  /** Excluir passa pelas travas (a permissão é outra pergunta). */
  canDelete: boolean;
  /** Clonar passa: a cópia não nasce sob um pai travado, nem de um registro cuja trava diz `clone: false`. */
  canClone: boolean;
  by: RecordLockSource | null;
}

export const OPEN_RECORD_LOCK_STATUS: RecordLockStatus = Object.freeze({ locked: false, canDelete: true, canClone: true, by: null });

/** A resposta de UMA trava; `null` quando a tela não a declara. */
export interface RecordLockPart {
  locked: boolean;
  canDelete: boolean;
  canClone: boolean;
}

export interface RecordLockParts {
  state?: RecordLockPart | null;
  parent?: RecordLockPart | null;
  window?: RecordLockPart | null;
}

const LOCK_SOURCES: readonly RecordLockSource[] = ['state', 'parent', 'window'];

/** As travas somam: qualquer uma trava, e cada gesto passa só se TODAS o deixam. */
export const composeRecordLockStatus = (parts: RecordLockParts): RecordLockStatus => {
  const declared = LOCK_SOURCES.flatMap((source) => {
    const part = parts[source];
    return part ? [{ source, part }] : [];
  });
  const by = declared.find(({ part }) => part.locked)?.source ?? null;
  return {
    locked: by !== null,
    canDelete: declared.every(({ part }) => part.canDelete),
    canClone: declared.every(({ part }) => part.canClone),
    by,
  };
};

/** A trava por estado do registro GRAVADO. */
export const stateLockPart = (declaration: unknown, stored: Record<string, unknown> | null | undefined): RecordLockPart | null => {
  const lock = readRecordLock(declaration);
  if (!lock) return null;
  return {
    locked: isRecordLocked(lock, stored),
    canDelete: recordLockAllowsDelete(lock, stored),
    canClone: recordLockAllowsClone(lock, stored),
  };
};

/**
 * A trava que vem do pai. `parentStored` ausente é o pai que não existe (o órfão) ou que ainda não foi lido:
 * não trava — como a regra, que só trava pelo pai que encontra.
 */
export const parentLockPart = (
  declaration: unknown,
  parentLockDeclaration: unknown,
  parentStored: Record<string, unknown> | null | undefined,
): RecordLockPart | null => {
  const lock = readParentRecordLock(declaration);
  if (!lock) return null;
  const locked = lock.malformed || parentRecordLocks(parentLockDeclaration, parentStored);
  // Clonar a linha cria outra linha sob o MESMO pai — e criar sob o pai travado é recusado.
  return { locked, canDelete: !locked, canClone: !locked };
};

/** O prazo da `editWindow`. Fechado, nada muda; a cópia é registro novo, com prazo próprio. */
export const windowLockPart = (declaration: unknown, createdAt: unknown, now: Date): RecordLockPart | null => {
  const spec = readEditWindow(declaration);
  if (!spec) return null;
  return { locked: !isEditWindowOpen(spec, createdAt, now), canDelete: editWindowAllowsDelete(spec, createdAt, now), canClone: true };
};

/** O que a tela declara e que decide a trava — `ScreenDefinition` serve, e o `PortalScreen` também. */
export interface RecordLockScreen {
  lock?: unknown;
  editWindow?: unknown;
  parentEntity?: string | null;
  parentFieldKey?: string | null;
}

export interface RecordLockStatusInput {
  screen: RecordLockScreen | null | undefined;
  /** O registro GRAVADO. Na criação, o pai é a única trava que conta — e ele vem em `parent`. */
  stored: Record<string, unknown> | null | undefined;
  isNew: boolean;
  /** A trava da tela do pai e o registro-pai gravado — só lidos numa tela `fromParent`. */
  parent?: { lock: unknown; record: Record<string, unknown> | null | undefined } | null;
  now: Date;
}

export const recordLockParts = (input: RecordLockStatusInput): RecordLockParts => ({
  state: input.isNew ? null : stateLockPart(input.screen?.lock, input.stored),
  parent: parentLockPart(input.screen?.lock, input.parent?.lock, input.parent?.record),
  window: input.isNew ? null : windowLockPart(input.screen?.editWindow, input.stored?.createdAt, input.now),
});

export const recordLockStatus = (input: RecordLockStatusInput): RecordLockStatus =>
  composeRecordLockStatus(recordLockParts(input));

/** O pai que decide a trava de uma tela `fromParent`: a coleção e o campo do vínculo. `null` nas demais. */
export const recordLockParentOfScreen = (screen: RecordLockScreen | null | undefined): RecordLockParent | null =>
  readParentRecordLock(screen?.lock) ? recordLockParentOf(screen?.parentEntity, screen?.parentFieldKey) : null;

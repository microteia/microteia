import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import type { Change, FirestoreEvent } from 'firebase-functions/v2/firestore';
import type { DocumentSnapshot } from 'firebase-admin/firestore';
import { getDI } from '../di/container';
import { planDefinitionOf, planStamp } from '../../domain/schema/plans';
import { organizationStatusOf } from '../../domain/schema/organizationStatus';
import { defaultExtensionsOnboardingOf } from '../../domain/schema/plugin/defaultExtensions';
import { SCHEMA_CHANGE_TRIGGER_OPTIONS, runSchemaChangeReconciler } from './shared/schemaChangeTrigger';
import { RETRIED_EVENT_OPTIONS, runRetriedEvent } from './shared/retriedEvent';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { MEMBER_ACCOUNT_DISABLED_FIELD } from '../../domain/schema/accountStatus';
import { EVENT_TRIGGER_CPU } from './shared/eventCpu';

const REGION = 'southamerica-east1';

type WriteEvent = FirestoreEvent<Change<DocumentSnapshot> | undefined, { tenantId: string }>;

const sameList = (a: string[] | null, b: string[] | null): boolean =>
  a !== null && b !== null && a.length === b.length && a.every((value, index) => value === b[index]);

type MemberData = Record<string, unknown> | null | undefined;

const listOf = (data: MemberData, field: string): string[] | null => {
  const value = data?.[field];
  return Array.isArray(value) ? (value as string[]) : null;
};

/**
 * Recalcula quando os perfis mudam, quando o documento nasce sem `permissions`, ou quando a marca de
 * conta desativada (#121) entra ou sai. A reativação só APAGA a marca — `suspended` e `permissions: []`
 * gravados na desativação ficam até alguém recompor; sem este gatilho, a conta reativada entrava e não
 * via nada, nem no escritório de que é dona.
 */
export const memberWriteNeedsRebuild = (before: MemberData, after: MemberData): boolean => {
  if (!after) return false;
  const rolesUnchanged = sameList(listOf(before, 'roleIds'), listOf(after, 'roleIds'));
  const alreadyMaterialized = listOf(after, 'permissions') !== null;
  const disabledUnchanged = (before?.[MEMBER_ACCOUNT_DISABLED_FIELD] === true) === (after[MEMBER_ACCOUNT_DISABLED_FIELD] === true);
  return !(rolesUnchanged && alreadyMaterialized && disabledUnchanged);
};

const rebuild = async (tenantId: string, userIds?: string[]): Promise<void> => {
  // O escritório em exclusão (#121) não recompõe nada: os membros estão sendo apagados com ele.
  if (await isOrganizationGone(tenantId)) return;
  const di = getDI();
  di.getPermissionCatalogCache().invalidate(tenantId);
  await di.getMaterializeMemberPermissionsUseCase().execute({ tenantId, ...(userIds ? { userIds } : {}) });
};

/**
 * O gatilho do MEMBRO só recalcula quando os perfis dele mudam, quando o documento nasce, ou quando a conta é
 * desativada ou reativada (`memberWriteNeedsRebuild`).
 *
 * A guarda não é economia: a rotina grava `permissions` NESTE documento, o que dispara este mesmo
 * gatilho. Sem ela haveria uma segunda invocação a cada escrita — que não gravaria nada, mas custaria
 * uma leitura do escritório inteiro.
 */
export const materializePermissionsOnMemberChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/members/{userId}', ...RETRIED_EVENT_OPTIONS },
  async (event: WriteEvent) => {
    const before = event.data?.before;
    const after = event.data?.after;
    if (!after?.exists) return;
    if (!memberWriteNeedsRebuild(before?.exists ? before.data() : null, after.data())) return;

    const userId = (after.data()?.userId as string | undefined) ?? after.id;
    await runRetriedEvent('permissions', event.params.tenantId, event.time, () => rebuild(event.params.tenantId, [userId]));
  },
);

/** Mudou o perfil: recalcula o escritório inteiro — quem o tinha e quem acabou de perdê-lo. */
export const materializePermissionsOnRoleChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/roles/{roleId}', ...RETRIED_EVENT_OPTIONS },
  async (event: WriteEvent) => {
    await runRetriedEvent('permissions', event.params.tenantId, event.time, () => rebuild(event.params.tenantId));
  },
);

/**
 * Mudou o CATÁLOGO — uma tela criada no Form Design, uma extensão instalada ou desligada.
 *
 * Recalcular aqui é o que dispensa gravar as dependências dentro do perfil: o perfil continua com o
 * que o administrador marcou, e o que ele arrasta é recomposto no dia em que a declaração mudar.
 */
export const materializePermissionsOnScreenChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/screenDefinitions/{screenId}', ...SCHEMA_CHANGE_TRIGGER_OPTIONS },
  async (event: WriteEvent) => {
    const { tenantId } = event.params;
    await runSchemaChangeReconciler('permissions', tenantId, event.time, () => rebuild(tenantId));
  },
);

export const materializePermissionsOnExtensionChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/installed_extensions/{extensionId}', ...SCHEMA_CHANGE_TRIGGER_OPTIONS },
  async (event: WriteEvent) => {
    const { tenantId } = event.params;
    await runSchemaChangeReconciler('permissions', tenantId, event.time, () => rebuild(tenantId));
  },
);

/**
 * O escritório trocou de PLANO (#24), e o teto mudou para todos os membros dele; foi SUSPENSO ou
 * reativado (#121), e todos perdem ou recuperam o acesso; ou trocou de DONO (#121), e o curinga passou
 * de um membro para outro. O nome da function ficou o do plano: renomeá-la
 * seria publicar outra e apagar esta.
 *
 * Na troca de dono, só os dois membros são recompostos: o dono anterior volta aos perfis que tinha, e
 * o novo recebe `*`. Até lá o anterior ainda tem o curinga no documento — os mesmos segundos de
 * qualquer troca de perfil.
 *
 * Só essas trocas acordam a recomposição. O documento do escritório muda por muitos motivos — nome,
 * logo, contador de membros a cada entrada —, e recompor a cada um seria pagar a leitura de todos os
 * membros por nada.
 */
export const materializePermissionsOnTenantPlanChange = onDocumentWritten(
  { document: 'tenants/{tenantId}', ...RETRIED_EVENT_OPTIONS },
  async (event: WriteEvent) => {
    const after = event.data?.after;
    if (!after?.exists) return;
    const before = event.data?.before?.data();
    const everyoneChanged = before?.plan !== after.data()?.plan
      || (!!before && organizationStatusOf(before) !== organizationStatusOf(after.data()));
    const previousOwner = before?.ownerId as string | undefined;
    const nextOwner = after.data()?.ownerId as string | undefined;
    const ownerChanged = !!before && previousOwner !== nextOwner;
    if (!everyoneChanged && !ownerChanged) return;
    const owners = [previousOwner, nextOwner].filter((id): id is string => typeof id === 'string' && id !== '');
    await runRetriedEvent('permissions', event.params.tenantId, event.time, () =>
      rebuild(event.params.tenantId, everyoneChanged ? undefined : owners));
  },
);

type PlanWriteEvent = FirestoreEvent<Change<DocumentSnapshot> | undefined, { planId: string }>;

const deniedStampOf = (snapshot: DocumentSnapshot | undefined): string =>
  snapshot?.exists ? planStamp(planDefinitionOf(snapshot.id, snapshot.data()).deniedPermissions) : '';

/**
 * O teto de um PLANO mudou: vale na hora para todos os escritórios que estão nele (#24).
 *
 * Renomear, arquivar ou mudar o limite padrão não muda o teto, e não acorda nada — o limite é copiado
 * para o escritório só quando ele nasce ou troca de plano. Excluir o plano conta como deixar de negar:
 * o escritório que ainda apontasse para ele fica sem restrição, como o escritório sem plano.
 *
 * Os escritórios são recompostos um a um, de propósito: em paralelo, um plano popular abriria centenas
 * de leituras de escritório inteiro ao mesmo tempo. O que falhar no meio não fica para sempre: a
 * digital do plano no membro diverge, e o navegador pede a recomposição (`syncTenantPermissions`).
 */
export const materializePermissionsOnPlanChange = onDocumentWritten(
  { document: 'plans/{planId}', region: REGION, timeoutSeconds: 540, ...EVENT_TRIGGER_CPU },
  async (event: PlanWriteEvent) => {
    if (deniedStampOf(event.data?.before) === deniedStampOf(event.data?.after)) return;
    const tenantIds = await getDI().getPlanRepository().tenantIdsOnPlan(event.params.planId);
    for (const tenantId of tenantIds) {
      try {
        await rebuild(tenantId);
      } catch (cause) {
        console.error('[materializePermissionsOnPlanChange]', tenantId, cause);
      }
    }
  },
);

type OnboardingWriteEvent = FirestoreEvent<Change<DocumentSnapshot> | undefined, { tenantId: string; documentId: string }>;

/** O que, na lista de instalação, decide a janela do teto: ainda há pendente, e quando o dono começou. */
const onboardingWindowKey = (snapshot: DocumentSnapshot | undefined): string => {
  if (!snapshot?.exists) return '';
  const onboarding = defaultExtensionsOnboardingOf(snapshot.data());
  return `${onboarding.pending.length > 0}:${onboarding.startedAt ?? ''}`;
};

/**
 * A janela de instalação das extensões padrão abriu ou fechou (#28). Fechar é o que importa: a lista
 * esvaziou, e o teto do plano tem de valer para o dono na hora — não só quando o prazo vencer. Tirar
 * uma extensão da lista sem esvaziá-la não muda a janela, e não acorda nada.
 */
export const materializePermissionsOnOnboardingChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/extension_onboarding/{documentId}', ...RETRIED_EVENT_OPTIONS },
  async (event: OnboardingWriteEvent) => {
    if (onboardingWindowKey(event.data?.before) === onboardingWindowKey(event.data?.after)) return;
    await runRetriedEvent('permissions', event.params.tenantId, event.time, () => rebuild(event.params.tenantId));
  },
);

const flagOn = (snapshot: DocumentSnapshot | undefined, path: readonly string[]): boolean => {
  if (!snapshot?.exists) return false;
  let current: unknown = snapshot.data();
  for (const key of path) current = current && typeof current === 'object' ? (current as Record<string, unknown>)[key] : undefined;
  return current === true;
};

/**
 * Um workflow passou a GERAR a própria permissão, ou deixou de gerar (#33) — o catálogo ganhou ou perdeu
 * "Executar: <fluxo>". Só a troca da marca acorda: salvar um fluxo é o gesto mais comum do designer, e
 * recompor o escritório inteiro a cada passo editado seria pagar a leitura de todos os membros por nada.
 * O nome não entra: o rótulo é resolvido na tela, e renomear não muda o que ninguém tem.
 */
export const materializePermissionsOnWorkflowAccessChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/workflow_definitions/{workflowId}', ...RETRIED_EVENT_OPTIONS },
  async (event: WriteEvent) => {
    const path = ['access', 'restricted'];
    if (flagOn(event.data?.before, path) === flagOn(event.data?.after, path)) return;
    await runRetriedEvent('permissions', event.params.tenantId, event.time, () => rebuild(event.params.tenantId));
  },
);

/** O mesmo, para o relatório do escritório que vira (ou deixa de ser) porta: "Abrir: <relatório>". */
export const materializePermissionsOnReportAccessChange = onDocumentWritten(
  { document: 'tenants/{tenantId}/reports/{reportId}', ...RETRIED_EVENT_OPTIONS },
  async (event: WriteEvent) => {
    const path = ['spec', 'access', 'restricted'];
    if (flagOn(event.data?.before, path) === flagOn(event.data?.after, path)) return;
    await runRetriedEvent('permissions', event.params.tenantId, event.time, () => rebuild(event.params.tenantId));
  },
);

import { getDI } from '../di/container';

/**
 * A situação do escritório para o trabalho que o servidor faz SEM membro nenhum no meio (#121) — o
 * barramento de automações, o relógio, o e-mail, o webhook, o agente, as extensões e os gatilhos por
 * documento. O membro que chama uma callable é recusado antes, na leitura do documento dele (`accessOf`).
 *
 * Cada evento custaria uma leitura do escritório, e ele muda de situação poucas vezes na vida; por isso o
 * cache. Suspender leva até isto para parar o servidor — as regras e as callables param no instante —,
 * e reativar, até isto para ele voltar. A exclusão espera MAIS que isto antes de começar
 * (`ORGANIZATION_DELETION_GRACE_MS`): é o que garante que toda instância já leu a marca.
 *
 * O escritório que não existe conta como suspenso e excluído. Ele nasce numa escrita só, junto com
 * `settings/tenant`, então nenhum gatilho de documento dele chega antes do próprio escritório: a ausência
 * só acontece depois da exclusão — o gatilho reentregue, a auditoria que chega atrasada.
 */
const CACHE_TTL_MS = 60_000;

interface OrganizationState {
  suspended: boolean;
  gone: boolean;
}

const cache = new Map<string, OrganizationState & { expiresAt: number }>();

const stateOf = async (tenantId: string): Promise<OrganizationState> => {
  const cached = cache.get(tenantId);
  if (cached && cached.expiresAt > Date.now()) return cached;
  const tenant = await getDI().getTenantRepository().getById(tenantId);
  const state = tenant
    ? { suspended: tenant.status === 'suspended', gone: tenant.deleting === true }
    : { suspended: true, gone: true };
  cache.set(tenantId, { ...state, expiresAt: Date.now() + CACHE_TTL_MS });
  return state;
};

export const isOrganizationSuspended = async (tenantId: string): Promise<boolean> =>
  (await stateOf(tenantId)).suspended;

/**
 * O escritório está sendo excluído, ou já foi. É a pergunta de TODO gatilho por documento de
 * `tenants/{tenantId}/…`: a exclusão apaga a árvore documento a documento, e cada um dispararia auditoria,
 * rollup, busca, projeção do portal e automação — trabalho para um escritório que não vai existir, e que
 * recriaria documentos dentro dele depois de apagado. `deletionGuards.test.ts` cobra a pergunta de cada
 * gatilho novo.
 */
export const isOrganizationGone = async (tenantId: string): Promise<boolean> =>
  (await stateOf(tenantId)).gone;

/** A recusa do escritório suspenso — a mesma chave que as callables devolvem ao membro. */
export const ORGANIZATION_SUSPENDED_MESSAGE = '@core.tenant/organization.suspended';

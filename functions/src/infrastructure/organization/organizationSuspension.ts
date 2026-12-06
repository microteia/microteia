import { getDI } from '../di/container';

/**
 * O escritório está suspenso (#121)? A pergunta do trabalho que o servidor faz SEM membro nenhum no
 * meio — o barramento de automações, o relógio, o e-mail, o webhook, o agente, as extensões. O membro
 * que chama uma callable é recusado antes, na leitura do documento dele (`accessOf`).
 *
 * Cada evento custaria uma leitura do escritório, e ele muda de situação uma vez na vida; por isso o
 * cache. Suspender leva até isto para parar o servidor — as regras e as callables param no instante —,
 * e reativar, até isto para ele voltar.
 */
const CACHE_TTL_MS = 60_000;

const cache = new Map<string, { suspended: boolean; expiresAt: number }>();

export const isOrganizationSuspended = async (tenantId: string): Promise<boolean> => {
  const cached = cache.get(tenantId);
  if (cached && cached.expiresAt > Date.now()) return cached.suspended;
  const tenant = await getDI().getTenantRepository().getById(tenantId);
  const suspended = tenant?.status === 'suspended';
  cache.set(tenantId, { suspended, expiresAt: Date.now() + CACHE_TTL_MS });
  return suspended;
};

/** A recusa do escritório suspenso — a mesma chave que as callables devolvem ao membro. */
export const ORGANIZATION_SUSPENDED_MESSAGE = '@core.tenant/organization.suspended';

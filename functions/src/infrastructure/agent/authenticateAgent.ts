import { isOrganizationSuspended } from '../organization/organizationSuspension';
import type { AgentGrant } from '../../domain/schema/agent/agentGrant';
import {
  agentCeiling,
  effectiveAgentPermissions,
  grantRefusal,
  hashAgentSecret,
  parseAgentToken,
  secretHashMatches,
} from '../../domain/schema/agent/agentGrant';
import { PERMISSION_AGENT_SKILLS_PERSONAL } from '../../domain/schema/access/kernelPermissions';
import { grants } from '../../domain/schema/access/memberPermissions';
import { AGENT_MCP_FUNCTION } from '../../domain/schema/agent/agentBackend';
import { getDI } from '../di/container';
import { grantedPermissions } from '../handlers/shared/requirePermission';

/**
 * Por que o acesso foi recusado.
 *
 * `unknown` cobre DUAS situações que não podem ser distinguidas: o acesso não existe, e o segredo não
 * bate. Separá-las diria a quem tenta se aquele id de acesso existe — e um oráculo de existência é
 * meio caminho para adivinhar o outro metade. As duas respondem igual, e o registro interno também.
 */
export type AgentAuthRefusal =
  | 'malformed'
  | 'inactive'
  | 'unknown'
  | 'revoked'
  | 'expired'
  | 'no-access'
  | 'suspended';

export interface AgentSession {
  tenantId: string;
  userId: string;
  grantId: string;
  grantName: string;
  /** O que este acesso PODE: a interseção, recalculada nesta chamada. */
  permissions: string[];
  /**
   * A pessoa pode ter skills pessoais HOJE. Vem do que ELA pode, e não do teto do acesso: o teto diz o que o
   * agente alcança, a skill pessoal não alcança nada, e cobrá-la dele a esconderia de todo conector ligado
   * antes de a permissão existir. Ausente é não.
   */
  personalSkills?: boolean;
  /** O teto declarado no acesso, para o recurso `office/info` poder mostrar a diferença. */
  ceiling: string[];
  expiresAt: Date | null;
  /** Quando este acesso foi usado da última vez, para o carimbo não ser gravado a cada chamada. */
  lastUsedAt: Date | null;
  /** O teto de containers do acesso (#74). Vazio = nenhum. */
  containers: string[];
}

export type AgentAuthOutcome =
  | { ok: true; session: AgentSession }
  | { ok: false; refusal: AgentAuthRefusal };

/**
 * As leituras, nomeadas em vez de posicionais — e injetadas para que a ORDEM das recusas seja
 * exercitada em teste sem Firestore nenhum. É o mesmo arranjo de `installationGate.ts`, e pelo mesmo
 * motivo: a lógica que decide quem entra é a que mais precisa de teste e a que menos pode depender de
 * um emulador para tê-lo.
 */
export interface AgentAuthDeps {
  readGrant: (tenantId: string, grantId: string) => Promise<AgentGrant | null>;
  claimsFunction: (tenantId: string, functionName: string) => Promise<boolean>;
  granted: (tenantId: string, userId: string) => Promise<string[]>;
  /** O catálogo de permissões do escritório — só lido quando o acesso acompanha coleções (#50). */
  catalog: (tenantId: string) => Promise<readonly { id: string; action: string; derived: boolean }[]>;
  now: () => Date;
  /** O escritório está suspenso (#121). Ausente: nenhum está. */
  organizationSuspended?: (tenantId: string) => Promise<boolean>;
}

/**
 * O token vira uma sessão, ou não vira nada.
 *
 * **Falha fechada em cada passo, e a ordem não é arbitrária.** O portão da extensão vem ANTES da
 * leitura do acesso: num escritório que desativou a extensão, nem a existência de um acesso é
 * observável — o desligamento é completo, e não "responde diferente". Vem antes também por custo, já
 * que ele é servido por cache e a leitura do acesso não é.
 *
 * A interseção vazia é recusada aqui em vez de deixada para cada operação. Um acesso que não alcança
 * nada não é um acesso degradado: quem o emitiu perdeu os perfis, ou o teto foi declarado com ids que
 * ele nunca teve. Responder "sem permissão" a cada uma das ferramentas esconderia isso atrás de
 * dez mensagens; recusar a sessão diz o que aconteceu, uma vez.
 */
export const authenticateAgent = async (
  rawToken: unknown,
  deps: AgentAuthDeps,
): Promise<AgentAuthOutcome> => {
  const parsed = parseAgentToken(rawToken);
  if (parsed === null) return { ok: false, refusal: 'malformed' };

  if (!(await deps.claimsFunction(parsed.tenantId, AGENT_MCP_FUNCTION))) {
    return { ok: false, refusal: 'inactive' };
  }

  const grant = await deps.readGrant(parsed.tenantId, parsed.grantId);
  // Sem dono não há de quem cruzar as permissões, e a interseção com um `userId` vazio seria a
  // resposta de outra pergunta. A checagem é redundante com o repositório de propósito: esta é a
  // fronteira, e uma fronteira que confia no filtro de quem a alimenta não é fronteira.
  if (grant === null || grant.userId === '') return { ok: false, refusal: 'unknown' };

  const presented = await hashAgentSecret(parsed.secret);
  if (!secretHashMatches(grant.secretHash, presented)) return { ok: false, refusal: 'unknown' };

  const refusal = grantRefusal(grant, deps.now());
  if (refusal !== null) return { ok: false, refusal };

  // Depois do segredo, como a revogação: quem não tem o token não fica sabendo do escritório. E antes das
  // permissões, que no escritório suspenso recusariam o dono com um erro, e não com o motivo (#121).
  if (await deps.organizationSuspended?.(parsed.tenantId)) return { ok: false, refusal: 'suspended' };

  const ceiling = grant.collectionActions.length > 0
    ? agentCeiling(grant, await deps.catalog(parsed.tenantId))
    : [...grant.permissions];
  const granted = await deps.granted(parsed.tenantId, grant.userId);
  const permissions = effectiveAgentPermissions(granted, ceiling);
  if (permissions.length === 0) return { ok: false, refusal: 'no-access' };

  return {
    ok: true,
    session: {
      tenantId: parsed.tenantId,
      userId: grant.userId,
      grantId: grant.id,
      grantName: grant.name,
      permissions,
      personalSkills: grants(granted, PERMISSION_AGENT_SKILLS_PERSONAL),
      ceiling,
      expiresAt: grant.expiresAt,
      lastUsedAt: grant.lastUsedAt,
      containers: grant.containers ?? [],
    },
  };
};

/** As leituras de verdade. */
export const agentAuthDeps = (): AgentAuthDeps => ({
  readGrant: (tenantId, grantId) => getDI().getAgentGrantRepository().getById(tenantId, grantId),
  claimsFunction: (tenantId, functionName) =>
    getDI().getInstalledExtensionCache().claimsFunction(tenantId, functionName),
  granted: grantedPermissions,
  organizationSuspended: isOrganizationSuspended,
  // O catálogo do CACHE (minutos), e não o recém-lido: esta leitura acontece a cada chamada do agente,
  // e uma coleção nova levar alguns minutos para entrar no teto é o preço de não ler o Firestore a
  // cada ferramenta.
  catalog: async (tenantId) => (await getDI().getPermissionCatalogCache().get(tenantId)).list,
  now: () => new Date(),
});

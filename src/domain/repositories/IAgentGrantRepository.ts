import type { AgentCollectionAction, AgentGrant } from '../schema/agent/agentGrant';

/** O que a tela informa ao emitir. O segredo, o hash e o id são do servidor. */
export interface AgentGrantInput {
  name: string;
  /** O TETO — ids do catálogo de permissões do escritório. Nunca o curinga. */
  permissions: string[];
  /**
   * As ações que o acesso ganha em toda coleção, inclusive nas que uma extensão criar depois (#50).
   * Vazio = só o teto listado em `permissions`.
   */
  collectionActions: AgentCollectionAction[];
  /** O teto de containers (#74): ids de registros da tela de container. Vazio = nenhum. */
  containers: string[];
  /** `null` = sem expiração. A revogação continua sendo o caminho garantido. */
  expiresInDays: number | null;
}

export interface IssuedAgentGrant {
  grantId: string;
  /**
   * O token em claro, e esta é a ÚNICA vez que ele existe: o Firestore guarda só o hash. A tela o
   * mostra uma vez e não tem como recuperá-lo depois — perdido, emite-se outro.
   */
  token: string;
}

/**
 * Os acessos de agente de IA.
 *
 * A LEITURA é direta do Firestore, autorizada pela regra (o dono lê o seu, quem tem `agent.manage` lê
 * todos). A ESCRITA é por callable, sem exceção: o segredo tem de ser sorteado no servidor e o
 * documento só pode nascer com o hash dele — uma escrita direta permitiria gravar um `secretHash`
 * escolhido, e quem escolhe o hash escolhe o token.
 *
 * A exceção é `remove`, direto pela regra: só alcança o acesso que já não autentica, e apagar não
 * grava campo nenhum.
 */
export interface IAgentGrantRepository {
  subscribe(
    tenantId: string,
    onUpdate: (grants: AgentGrant[]) => void,
    onError?: (error: Error) => void,
  ): () => void;
  issue(tenantId: string, input: AgentGrantInput): Promise<IssuedAgentGrant>;
  revoke(tenantId: string, grantId: string): Promise<boolean>;
  /** Tira da lista um acesso revogado ou vencido. O ativo é recusado pela regra. */
  remove(tenantId: string, grantId: string): Promise<void>;
}

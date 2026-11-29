// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/agent/agentGrant.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import { UNRESTRICTED_PERMISSION } from '../access/memberPermissions';
import { deniedByPlan } from '../access/planCeiling';

/**
 * A coleção dos acessos de agente. Reservada, como toda coleção que o kernel serve por regra
 * nomeada — ela não pode ser reivindicada por uma tela.
 */
export const AGENT_GRANTS_COLLECTION = 'agentGrants';

/**
 * O prefixo existe para que um segredo colado no lugar errado seja RECONHECÍVEL — por quem revisa um
 * log, e por um varredor de segredo em repositório. Um token que se parece com qualquer texto é um
 * token que ninguém percebe ter vazado.
 */
export const AGENT_TOKEN_PREFIX = 'mt_';

/**
 * 43 caracteres de um alfabeto de 64 são 258 bits. O alfabeto tem 64 símbolos de propósito: 64 divide
 * 256, então `byte & 63` é uniforme e o sorteio não precisa de rejeição para ficar sem viés.
 */
export const AGENT_SECRET_LENGTH = 43;
const SECRET_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/**
 * O que o Firestore guarda de um acesso de agente.
 *
 * O segredo NÃO está aqui, e nem em subcoleção: só o hash dele. É a diferença em relação à chave de
 * `aiConnections`, e ela é a favor — aquela precisa ser lida pelo servidor para chamar o provedor, e
 * esta nunca precisa ser lida por ninguém. Não havendo o que ler, não há como vazar.
 */
export interface AgentGrant {
  id: string;
  tenantId: string;
  /** De quem é o acesso. É o conjunto DELE que limita o do agente, a cada chamada. */
  userId: string;
  name: string;
  /**
   * O TETO que este acesso declara, em ids do catálogo que o escritório já tem.
   *
   * Não é o que o agente pode: é o que ele pode NO MÁXIMO. O que vale é a interseção com o conjunto
   * do usuário, recalculada a cada chamada — ver `effectiveAgentPermissions`.
   */
  permissions: string[];
  /**
   * As ações que este acesso ganha em TODA coleção que o escritório tiver no momento da chamada —
   * inclusive as que uma extensão criar depois da emissão (#50). Vazio (o normal, e o de todo acesso
   * gravado antes do campo) = só o que `permissions` lista.
   *
   * Continua sendo TETO: a interseção com o conjunto de quem emitiu vale como sempre, então o acesso
   * nunca passa do que a pessoa pode — ele só deixa de ficar para trás quando o escritório cresce.
   */
  collectionActions: AgentCollectionAction[];
  /**
   * O teto de CONTAINERS (#74): os registros da tela de container a que este acesso se limita — o robô
   * de uma empresa cliente que nunca alcança outra. Vazio (o normal) = nenhum teto além da visibilidade
   * de quem emitiu. A supervisão da raiz não o supera: é o token vendo menos que o dono dele.
   */
  containers: string[];
  secretHash: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
  createdBy: string;
  /**
   * De onde o acesso veio: digitado na tela, ou consentido num fluxo de OAuth.
   *
   * Não muda nada em quem AUTENTICA — os dois caminhos produzem o mesmo token e passam pela mesma
   * interseção. Muda o que a tela mostra, e muda o que o `/token` tem direito de rotacionar.
   */
  origin: AgentGrantOrigin;
  /**
   * Quando o SEGREDO atual morre — distinto de `expiresAt`, que é quando o CONSENTIMENTO morre.
   *
   * Conflatar os dois foi a primeira tentativa, e ela obrigava a escolher entre um access token de
   * vida curta e um acesso que some da tela uma hora depois do último uso. São duas perguntas
   * diferentes: "esta credencial ainda vale?" e "esta pessoa ainda autorizou?". `null` no caminho da
   * tela, onde o token emitido não é rotacionado por ninguém.
   */
  accessExpiresAt: Date | null;
  /** Hash do refresh token vigente. Rotacionado a cada uso, como a spec exige de cliente público. */
  refreshHash: string | null;
  /** A URL do documento de identidade do cliente OAuth, para a tela dizer QUEM está conectado. */
  clientId: string | null;
}

export type AgentGrantOrigin = 'manual' | 'oauth';

/** As ações de coleção que um acesso pode acompanhar — as quatro que toda coleção rende de graça. */
export const AGENT_COLLECTION_ACTIONS = ['read', 'create', 'update', 'delete'] as const;

export type AgentCollectionAction = (typeof AGENT_COLLECTION_ACTIONS)[number];

/** O valor gravado, como o acesso o entende: só as quatro ações, sem repetição, na ordem canônica. */
/** Quantos containers um acesso pode nomear — um teto que se lê numa tela, não uma lista sem fim. */
export const AGENT_GRANT_MAX_CONTAINERS = 50;

/** Os containers gravados num acesso: só texto não vazio, sem repetição. */
export const readAgentContainers = (value: unknown): string[] =>
  Array.isArray(value)
    ? [...new Set(value.filter((one): one is string => typeof one === 'string' && one.trim() !== '').map((one) => one.trim()))]
    : [];

export const readCollectionActions = (value: unknown): AgentCollectionAction[] =>
  Array.isArray(value) ? AGENT_COLLECTION_ACTIONS.filter((action) => value.includes(action)) : [];

/**
 * O TETO do acesso nesta chamada: o que ele lista mais, para cada ação acompanhada, a permissão
 * daquela ação em toda coleção do catálogo atual. A coleção vem do CATÁLOGO, e não de uma lista
 * guardada no acesso: é ele que sabe quais coleções o escritório tem agora, e é por isso que a
 * criada depois da emissão entra sem reemitir nada.
 *
 * `derived` com uma das quatro ações é exatamente a permissão de COLEÇÃO: só coleção rende CRUD
 * (`deriveCrud`); um artefato rende "Executar"/"Abrir", e a permissão que uma extensão declara com o
 * mesmo formato não é derivada — acompanhá-la concederia o que ninguém escolheu.
 */
export const agentCeiling = (
  grant: Pick<AgentGrant, 'permissions' | 'collectionActions'>,
  catalog: readonly { id: string; action: string; derived: boolean }[],
): string[] => {
  const actions = new Set<string>(grant.collectionActions);
  if (actions.size === 0) return [...grant.permissions];
  const followed = catalog
    .filter((permission) => permission.derived && actions.has(permission.action))
    .map((permission) => permission.id);
  return [...new Set([...grant.permissions, ...followed])];
};

export interface ParsedAgentToken {
  tenantId: string;
  grantId: string;
  secret: string;
}

/**
 * Um identificador do Firestore, e nada além disso.
 *
 * O ponto é o separador do token, então um segmento que o contenha tornaria o parse ambíguo — e um
 * parse ambíguo de credencial é o caminho para dois tokens diferentes casarem com o mesmo registro.
 */
const SEGMENT_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const SECRET_PATTERN = new RegExp(`^[A-Za-z0-9_-]{${AGENT_SECRET_LENGTH}}$`);

/**
 * O escritório viaja DENTRO do token, e é por isso que achar o acesso é uma leitura pontual em vez de
 * uma consulta por hash sobre todos os escritórios do projeto.
 *
 * Não é vazamento: quem tem o token é o dono dele, e ele já sabe de que escritório é. É o mesmo
 * arranjo de um token de Slack, que carrega o time, ou de uma chave de Stripe, que carrega o modo.
 */
export const buildAgentToken = (parsed: ParsedAgentToken): string | null =>
  buildTripleToken(AGENT_TOKEN_PREFIX, {
    scope: parsed.tenantId,
    id: parsed.grantId,
    secret: parsed.secret,
  });

/**
 * A forma `<prefixo><escopo>.<id>.<segredo>`, sem saber o que ela credencia.
 *
 * Existe generalizada porque o OAuth precisa da MESMA forma para o refresh token e para o código de
 * autorização, e a regra que ela carrega — o ponto é separador, então nenhum segmento pode contê-lo —
 * é exatamente a que não pode ser reescrita de memória num segundo lugar. Um parse ambíguo de
 * credencial é o caminho para dois valores diferentes casarem com o mesmo registro.
 */
export interface TripleToken {
  /** O que delimita a busca — o escritório, em todos os usos de hoje. */
  scope: string;
  /** O documento que o segredo credencia. */
  id: string;
  secret: string;
}

export const buildTripleToken = (prefix: string, parsed: TripleToken): string | null => {
  if (!SEGMENT_PATTERN.test(parsed.scope)) return null;
  if (!SEGMENT_PATTERN.test(parsed.id)) return null;
  if (!SECRET_PATTERN.test(parsed.secret)) return null;
  return `${prefix}${parsed.scope}.${parsed.id}.${parsed.secret}`;
};

export const parseTripleToken = (prefix: string, raw: unknown): TripleToken | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith(prefix)) return null;

  const parts = trimmed.slice(prefix.length).split('.');
  if (parts.length !== 3) return null;

  const [scope, id, secret] = parts;
  if (!SEGMENT_PATTERN.test(scope)) return null;
  if (!SEGMENT_PATTERN.test(id)) return null;
  if (!SECRET_PATTERN.test(secret)) return null;

  return { scope, id, secret };
};

/**
 * `null` para tudo o que não é exatamente um token nosso — e o chamador trata isso como recusa, nunca
 * como "então procure de outro jeito".
 */
export const parseAgentToken = (raw: unknown): ParsedAgentToken | null => {
  const triple = parseTripleToken(AGENT_TOKEN_PREFIX, raw);
  return triple === null
    ? null
    : { tenantId: triple.scope, grantId: triple.id, secret: triple.secret };
};

/**
 * Web Crypto, e não `node:crypto`: este arquivo é sincronizado para as functions E entra no bundle do
 * navegador, e `crypto.subtle` é o único SHA-256 que existe nos dois. O navegador não chama isto hoje
 * — só a callable que emite e o gateway que confere —, mas um módulo de domínio que só compila num
 * dos dois lados é uma armadilha esperando o primeiro import.
 */
export const hashAgentSecret = async (secret: string): Promise<string> => {
  const bytes = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
};

/** Sorteia o segredo. Só quem EMITE chama isto, e emitir é sempre no servidor. */
export const generateAgentSecret = (): string => {
  const bytes = new Uint8Array(AGENT_SECRET_LENGTH);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => SECRET_ALPHABET[byte & 63]).join('');
};

/**
 * Comparação em tempo constante.
 *
 * Comparar hash com `===` deixa vazar, pelo tempo, quantos caracteres iniciais casaram — e um hash é
 * exatamente o valor que um atacante pode ir refinando. O custo aqui é uma varredura de 64 caracteres.
 */
export const secretHashMatches = (expected: string, actual: string): boolean => {
  if (expected.length !== actual.length) return false;
  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  }
  return difference === 0;
};

/**
 * Por que o acesso não vale — ou `null` quando ele vale.
 *
 * Devolve o MOTIVO e não um booleano porque quem chama precisa dizer ao agente o que corrigir:
 * "expirado" pede um token novo, "revogado" pede falar com quem revogou, e os dois são muito
 * diferentes de "não existe".
 */
export type AgentGrantRefusal = 'revoked' | 'expired';

export const grantRefusal = (
  grant: Pick<AgentGrant, 'revokedAt' | 'expiresAt'> & Partial<Pick<AgentGrant, 'accessExpiresAt'>>,
  now: Date,
): AgentGrantRefusal | null => {
  if (grant.revokedAt !== null) return 'revoked';
  if (grant.expiresAt !== null && grant.expiresAt.getTime() <= now.getTime()) return 'expired';
  // O segredo vencido responde `expired` — o MESMO motivo, e de propósito. Para quem apresentou o
  // token a diferença não existe: nos dois casos a saída é obter outro, e o 401 é o que faz um
  // cliente de OAuth ir renovar em vez de desistir. Separá-los só acrescentaria um estado que
  // ninguém trata diferente.
  const accessExpiresAt = grant.accessExpiresAt ?? null;
  if (accessExpiresAt !== null && accessExpiresAt.getTime() <= now.getTime()) return 'expired';
  return null;
};

/**
 * O que o agente PODE: a interseção do que o usuário tem com o teto que o acesso declara.
 *
 * Duas propriedades saem daqui, e são elas que dispensam um segundo modelo de autorização:
 *
 * - um acesso de agente **nunca** excede o do usuário que o emitiu, mesmo que o teto peça mais —
 *   então emitir um acesso para si mesmo não concede nada de novo, e não precisa de permissão;
 * - tirar o perfil do usuário estreita o agente na chamada seguinte, sem tocar no token.
 *
 * O curinga do dono (`*` no conjunto CONCEDIDO) é a AUSÊNCIA de limite, não uma permissão — então ele
 * interseca para exatamente o teto declarado. Sem este caso, o dono do escritório receberia acesso
 * irrestrito em todo token que emitisse, que é o oposto de declarar um teto. O que o PLANO nega ao
 * dono (`!<id>`) sai do teto também: o agente não passa do que o escritório contratou.
 *
 * O curinga do LADO do teto é recusado na emissão, e não aqui: um teto irrestrito é uma decisão de
 * quem emite, não um detalhe de resolução.
 */
export const effectiveAgentPermissions = (
  granted: readonly string[],
  ceiling: readonly string[],
): string[] => {
  const declared = [...new Set(ceiling)].filter((permission) => permission !== UNRESTRICTED_PERMISSION);
  if (granted.includes(UNRESTRICTED_PERMISSION)) {
    return declared.filter((permission) => !deniedByPlan(granted, permission)).sort();
  }
  const held = new Set(granted);
  return declared.filter((permission) => held.has(permission)).sort();
};

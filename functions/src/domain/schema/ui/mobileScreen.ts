// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/ui/mobileScreen.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/ui/mobileScreen.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * O que uma tela declara sobre o CELULAR (`ScreenDefinition.mobile`).
 *
 * `enabled` decide só se ela está no MENU da casca móvel, e não se ela abre lá: um aviso, a resposta do
 * assistente ou um campo de referência leva a qualquer registro que a pessoa possa ler. Escolher o menu
 * existe porque vinte cadastros numa tela de 6 polegadas escondem os três que se consulta na rua — não
 * é permissão, e tratá-la como uma deixaria link morto em toda notificação.
 */
export interface MobileScreenDeclaration {
  enabled: boolean;
  /** A posição no menu do celular, do menor para o maior. Ausente = depois das que declaram. */
  order?: number | null;
}

/** O primeiro kernel com a casca móvel. Um anterior ignora a chave e só tem o espaço de trabalho do computador. */
export const MOBILE_SINCE_KERNEL = '2.178.0';

export interface MobileScreenIssue {
  message: string;
  messageParams: Record<string, string>;
}

/** As frases de cada problema — literais, para que `verify-messages` confira que existem. */
const ISSUE_KEYS = {
  'not-object': '@core.records/mobile.issue.not-object',
  'enabled': '@core.records/mobile.issue.enabled',
  'order': '@core.records/mobile.issue.order',
} as const;

const issue = (code: keyof typeof ISSUE_KEYS, where: string): MobileScreenIssue => ({
  message: ISSUE_KEYS[code],
  messageParams: { where },
});

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isOrder = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** O que está ERRADO na declaração, para o `check` do pacote. A leitura é tolerante e nunca recusa. */
export const mobileScreenIssues = (raw: unknown, where = 'mobile'): MobileScreenIssue[] => {
  if (raw === undefined || raw === null) return [];
  if (!isPlainObject(raw)) return [issue('not-object', where)];
  return [
    ...(typeof raw.enabled === 'boolean' ? [] : [issue('enabled', `${where}.enabled`)]),
    ...(raw.order === undefined || raw.order === null || isOrder(raw.order) ? [] : [issue('order', `${where}.order`)]),
  ];
};

/** A declaração como a casca a entende, ou `null`: só `enabled: true` escrito põe a tela no menu. */
export const readMobileScreen = (raw: unknown): MobileScreenDeclaration | null => {
  if (!isPlainObject(raw)) return null;
  return {
    enabled: raw.enabled === true,
    ...(isOrder(raw.order) ? { order: raw.order } : {}),
  };
};

/**
 * A declaração depois de a extensão se ATUALIZAR. O `enabled` que já estava na tela prevalece sobre o do
 * pacote: quem tirou uma tela do celular decidiu isso para a própria equipe, e a versão seguinte, que
 * continua declarando `enabled: true`, a devolveria calada. O resto vem do pacote, e a ausência dele não
 * apaga o que o escritório ligou.
 */
export const mergeMobileScreen = (
  declared: MobileScreenDeclaration | null | undefined,
  existing: MobileScreenDeclaration | null | undefined,
): MobileScreenDeclaration | null => {
  if (!declared) return existing ?? null;
  return existing ? { ...declared, enabled: existing.enabled === true } : declared;
};

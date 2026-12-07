// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/report/reportPromptContainer.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/report/reportPromptContainer.ts
// é GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { parsePath, resolvePath } from '../pathResolver';
import type { SchemaContext } from '../pathResolver';
import { resolveQueryTable } from '../querySpec';
import { containerCollectionOf, resolveMemberVisibility } from '../memberVisibility';
import type { ReportPrompt, ReportSpec } from './reportSpec';

/**
 * A coleção cujo REGISTRO responde o filtro — a referência que o caminho alcança, ou a própria tabela
 * quando ele termina em `id` —, ou `null` quando o filtro não pergunta por um registro.
 *
 * O `id` entra pela mesma razão da tela (`recordIdFieldAt`): o filtro "qual conta" num relatório SOBRE
 * contas é a mesma pergunta que o `account` num relatório sobre lançamentos.
 */
export const promptRecordCollection = (ctx: SchemaContext, table: string, path: string): string | null => {
  const resolved = resolveQueryTable(table, ctx);
  if (!resolved) return null;
  const segments = parsePath(path);
  const last = segments[segments.length - 1];
  if (last?.kind === 'key' && last.name === 'id') {
    if (segments.length === 1) return resolved.root.kind === 'entity' ? String(resolved.root.entityKey) : null;
    const before = resolvePath(ctx, resolved.root, segments.slice(0, -1));
    return before.valid && before.node.kind === 'entity' ? before.node.collection : null;
  }
  const resolution = resolvePath(ctx, resolved.root, segments);
  if (!resolution.valid) return null;
  return resolution.node.kind === 'entity' || resolution.node.kind === 'entityList'
    ? resolution.node.collection
    : null;
};

/** O kernel em que `fromContainer` passou a ser lido — antes, o filtro abria vazio, como os outros. */
export const REPORT_PROMPT_CONTAINER_SINCE_KERNEL = '2.162.0';

export const promptFromContainer = (prompt: ReportPrompt): boolean => prompt.fromContainer === true;

/** A tela de container do escritório (#74), lida do esquema; `null` quando ele não declarou nenhuma. */
export const schemaContainerCollection = (ctx: SchemaContext): string | null => containerCollectionOf(
  [...ctx.screens.keys()].map((key) => [key, resolveMemberVisibility(ctx, key)] as const),
);

/**
 * O filtro que o container de fato RESPONDE: declarado `fromContainer` E apontando a tela de container.
 *
 * As duas condições, e não só a declaração: o filtro mal apontado (`mes`) recebia o id do container como
 * resposta, e o relatório voltava zerado — achado no E2E da #120. A validação avisa que ele abre vazio, e
 * é isso que ele faz.
 */
export const promptAnsweredByContainer = (
  ctx: SchemaContext,
  table: string,
  prompt: ReportPrompt,
  containerCollection: string | null,
): boolean => promptFromContainer(prompt)
  && containerCollection !== null
  && promptRecordCollection(ctx, table, prompt.path) === containerCollection;

/**
 * As respostas com o container de trabalho no lugar de cada filtro `fromContainer` que NÃO veio (#120).
 *
 * Só a chave ausente: a enviada — vazia inclusive, que é "sem restrição" — é resposta de quem roda, e o
 * container não passa por cima dela. É a mesma fronteira do `default`, e por isso a função roda ANTES de
 * ele: com container escolhido, é o container que responde; sem, o `default` do autor.
 */
export const withContainerAnswers = (
  spec: ReportSpec,
  values: Record<string, unknown>,
  containerId: string | null | undefined,
  ctx: SchemaContext,
): Record<string, unknown> => {
  const id = typeof containerId === 'string' ? containerId.trim() : '';
  if (id === '') return values;
  const containerCollection = schemaContainerCollection(ctx);
  const filled = (spec.presentation?.prompts ?? [])
    .filter((prompt) => promptAnsweredByContainer(ctx, spec.dataset.table, prompt, containerCollection)
      && !Object.prototype.hasOwnProperty.call(values, prompt.key));
  if (filled.length === 0) return values;
  return { ...values, ...Object.fromEntries(filled.map((prompt) => [prompt.key, id])) };
};

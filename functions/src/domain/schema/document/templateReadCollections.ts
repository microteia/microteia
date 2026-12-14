// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/document/templateReadCollections.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════════
// FONTE ÚNICA — a cópia em functions/src/domain/schema/document/templateReadCollections.ts é
// GERADA por scripts/sync-schemas.cjs (npm run sync-schemas). Nunca edite a cópia.
// ═══════════════════════════════════════════════════════════════════════════════

import { resolveQueryTable } from '../querySpec';
import type { PathRoot, SchemaContext } from '../pathResolver';
import { parsePath, resolvePath } from '../pathResolver';
import type { DocumentTemplateDataset } from './documentTemplate';
import { datasetOrder, datasetPredicates } from './documentTemplate';
import { datasetRecordPaths } from './datasetConditions';
import type { TemplatePaths } from './templateGrammar';

/**
 * O destino de cada referência que os caminhos atravessam — `cliente.cidade` lê Clientes.
 *
 * Os hops são colhidos mesmo de um caminho que não resolve inteiro, como em `reportSourceCollections`:
 * a lista do que se cobra nunca pode ser MENOR que o que a hidratação lê.
 *
 * `comparesId` é o caminho de uma condição ou de uma ordem: ali, o que TERMINA na referência
 * (`contractId`, o `via`) compara o id gravado e não lê o apontado — só o que passa por ela lê.
 */
export const hopCollections = (
  ctx: SchemaContext,
  root: PathRoot,
  paths: readonly string[],
  comparesId = false,
): string[] => {
  const collections = new Set<string>();
  for (const raw of paths) {
    const path = raw.trim();
    for (const hop of resolvePath(ctx, root, parsePath(path)).hops) {
      if (comparesId && hop.atPath === path) continue;
      collections.add(hop.targetCollection);
    }
  }
  return [...collections];
};

/**
 * Toda coleção que gerar um modelo de REGISTRO lê, além do próprio registro (#146): a tela de cada
 * lista (`from`) e o destino de cada referência atravessada — no texto, nos `{ field }` das condições,
 * dentro dos laços, nas condições e na ordem das listas.
 *
 * É a lista que o gesto, a pré-visualização e o agente cobram de quem gera, e ela é DERIVADA dos
 * caminhos que a leitura hidrata, não declarada: um modelo não consegue esconder uma tela lendo-a por
 * um caminho que a cobrança não visse. Sem ela, quem lê só o registro recebia no PDF as linhas de uma
 * tela que o perfil dele não abre — o vazamento que `requireReportAccess` já fecha nos relatórios.
 *
 * A coleção do PRÓPRIO registro só entra quando outro caminho volta a ela (uma lista de registros da
 * mesma tela, uma referência a outro registro dela): o registro em si é cobrado por quem chama, pelo
 * destino — anexar cobra a edição, não a leitura.
 *
 * Um laço que não é uma lista do modelo percorre um campo do registro (`{{#each etiquetas}}`): os
 * caminhos de dentro dele partem dos itens, e por isso entram prefixados pelo laço.
 */
export const recordTemplateReadCollections = (
  ctx: SchemaContext,
  collection: string,
  datasets: readonly DocumentTemplateDataset[] | undefined,
  paths: TemplatePaths,
): string[] => {
  const collections = new Set<string>();
  const datasetNames = new Set((datasets ?? []).map((dataset) => dataset.name));
  const table = resolveQueryTable(collection, ctx);
  if (table) {
    const recordPaths = [
      ...paths.root.filter((path) => !datasetNames.has(path.split('.')[0])),
      ...datasetRecordPaths(datasets),
      ...[...paths.loops]
        .filter(([loop]) => !datasetNames.has(loop))
        .flatMap(([loop, inner]) => [loop, ...inner.map((path) => `${loop}.${path}`)]),
    ];
    hopCollections(ctx, table.root, recordPaths).forEach((one) => collections.add(one));
  }
  for (const dataset of datasets ?? []) {
    const child = resolveQueryTable(dataset.from, ctx);
    if (!child) continue;
    collections.add(child.physicalCollection);
    const compared = [
      ...datasetPredicates(dataset).map((predicate) => predicate.path),
      ...datasetOrder(dataset).map((order) => order.path),
    ];
    [
      ...hopCollections(ctx, child.root, paths.loops.get(dataset.name) ?? []),
      ...hopCollections(ctx, child.root, compared, true),
    ].forEach((one) => collections.add(one));
  }
  return [...collections];
};

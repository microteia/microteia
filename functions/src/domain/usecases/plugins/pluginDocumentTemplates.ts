// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/pluginDocumentTemplates.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin, TemplateField } from '../../entities/MarketplacePlugin';
import { AGGREGATION_ORDER_SYSTEM_KEYS } from '../../schema/aggregationSpec';
import type { DocumentTemplateDataset, DocumentTemplateSpec } from '../../schema/document/documentTemplate';
import {
  DOCUMENT_DATASET_ORDER_LIST_SINCE_KERNEL,
  DOCUMENT_DATASET_PARENT_ANCHOR_SINCE_KERNEL,
  DOCUMENT_DATASET_WHERE_SINCE_KERNEL,
  DOCUMENT_LONG_LIST_SINCE_KERNEL,
  DOCUMENT_PAGE_LAYOUT_SINCE_KERNEL,
  DOCUMENT_TEMPLATE_POINT,
  DOCUMENT_TEXT_PAGED_SINCE_KERNEL,
  DOCUMENT_TEXT_SINCE_KERNEL,
  datasetOrder,
  datasetOrderIssues,
  isLongListDataset,
  usesPageLayout,
  usesDatasetOrderList,
  usesDatasetParentAnchor,
  usesDatasetWhere,
} from '../../schema/document/documentTemplate';
import { rangeExcludesBelow } from '../../schema/plugin/semver';
import type { LocalizedIssue } from './pluginReferences';

interface DeclaredDataset {
  template: string;
  format: unknown;
  dataset: DocumentTemplateDataset;
  /** A tela do modelo, como o pacote a endereça — é dela que `{ field }` lê. */
  screen: { key: unknown; sourceId: unknown };
}

const declaredDatasets = (pkg: MarketplacePlugin): DeclaredDataset[] =>
  (pkg.manifest.contributes ?? [])
    .filter((contribution) => contribution?.point === DOCUMENT_TEMPLATE_POINT)
    .flatMap((contribution) => {
      const metadata = contribution.metadata as
        | { key?: unknown; format?: unknown; datasets?: unknown; collection?: unknown; screenSourceId?: unknown }
        | undefined;
      const template = typeof metadata?.key === 'string' ? metadata.key : String(contribution.id ?? '');
      const datasets = Array.isArray(metadata?.datasets) ? metadata.datasets : [];
      const screen = { key: metadata?.collection, sourceId: metadata?.screenSourceId };
      return datasets
        .filter((dataset): dataset is DocumentTemplateDataset => typeof dataset === 'object' && dataset !== null)
        .map((dataset) => ({ template, format: metadata?.format, dataset, screen }));
    });

/** Os campos de uma tela, quando ela vem no PRÓPRIO pacote — pelo `sourceId`, como a instalação a endereça. */
const packagedScreenFields = (pkg: MarketplacePlugin, key: unknown, sourceId: unknown): TemplateField[] | null => {
  const screens = pkg.screens ?? [];
  const screen = typeof sourceId === 'string' && sourceId !== ''
    ? screens.find((one) => one.sourceId === sourceId)
    : screens.find((one) => one.key === key);
  if (!screen) return null;
  const patched = (pkg.screenPatches ?? [])
    .filter((patch) => patch.target === screen.key || (screen.sourceId !== undefined && patch.target === screen.sourceId))
    .flatMap((patch) => patch.fields);
  return [...screen.fields, ...patched];
};

const packagedFields = (pkg: MarketplacePlugin, dataset: DocumentTemplateDataset): TemplateField[] | null =>
  packagedScreenFields(pkg, dataset.from, dataset.fromSourceId);

/**
 * As condições dos datasets (#134): o campo comparado da tela dos filhos e o `{ field }` da tela do
 * modelo, quando cada tela vem no pacote. O caminho que atravessa uma referência é conferido só no
 * primeiro passo — o resto mora na tela apontada, que pode não estar aqui.
 */
const datasetWhereFieldIssues = (pkg: MarketplacePlugin, datasets: DeclaredDataset[]): LocalizedIssue[] =>
  datasets.flatMap(({ template, dataset, screen }) => {
    const where = Array.isArray(dataset.where) ? dataset.where : [];
    if (where.length === 0) return [];
    const list = String(dataset.name ?? '');
    const keysOf = (fields: TemplateField[] | null): Set<string> | null =>
      fields ? new Set([...fields.map((field) => field.key), ...AGGREGATION_ORDER_SYSTEM_KEYS, 'id']) : null;
    const own = keysOf(packagedFields(pkg, dataset));
    const record = keysOf(packagedScreenFields(pkg, screen.key, screen.sourceId));
    return where.flatMap((predicate): LocalizedIssue[] => {
      const path = typeof predicate?.path === 'string' ? predicate.path.trim() : '';
      const value = predicate?.value as { field?: unknown } | undefined;
      const field = typeof value?.field === 'string' ? value.field.trim() : '';
      return [
        ...(own && path !== '' && !own.has(path.split('.')[0])
          ? [{ message: '@core.marketplace/issue.document.where.unknown', messageParams: { template, list, path } }]
          : []),
        ...(record && field !== '' && !record.has(field.split('.')[0])
          ? [{ message: '@core.marketplace/issue.document.where.field-unknown', messageParams: { template, list, field } }]
          : []),
      ];
    });
  });

/**
 * As condições — ou o dataset sem `via` — exigem o kernel que as lê: um anterior ignoraria `where` e
 * poria no documento todos os registros da tela, que parece uma lista certa.
 */
const datasetWhereKernelIssues = (pkg: MarketplacePlugin, datasets: DeclaredDataset[]): LocalizedIssue[] => {
  // A âncora pelo pai pede mais que as condições: o kernel de 2.174.0 recusaria essa lista ao gerar.
  const throughParent = datasets.find(({ dataset }) => usesDatasetParentAnchor(dataset));
  const conditioned = throughParent ?? datasets.find(({ dataset }) => usesDatasetWhere(dataset));
  const minimum = throughParent ? DOCUMENT_DATASET_PARENT_ANCHOR_SINCE_KERNEL : DOCUMENT_DATASET_WHERE_SINCE_KERNEL;
  if (!conditioned || rangeExcludesBelow(pkg.manifest.kernel ?? '', minimum)) return [];
  return [{
    message: '@core.marketplace/issue.document.where.kernel',
    messageParams: {
      template: conditioned.template,
      list: String(conditioned.dataset.name ?? ''),
      minimum,
    },
  }];
};

/**
 * A ordem dos datasets dos modelos de documento do pacote: a forma, os campos e o `kernel`.
 *
 * O campo só é conferido quando a tela dos filhos vem no próprio pacote — a de uma dependência ou a do
 * escritório não está aqui para ser lida, e recusar o que não se pode ver recusaria um pacote certo. É
 * a mesma regra do `orderBy` do `latest` (`packageAggregationIssues`), e pelo mesmo motivo: uma chave
 * que não existe não falha ao instalar, falha ao gerar, no escritório do cliente.
 *
 * A checagem do `kernel` é o que faz um kernel ANTIGO recusar o pacote: ele leria a lista como o nome
 * de um campo, e o documento deixaria de sair sem nada dizer por quê.
 */
export const packageDocumentTemplateIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const datasets = declaredDatasets(pkg);

  const shape = datasets.flatMap(({ template, dataset }) =>
    datasetOrderIssues(dataset, '').map((issue): LocalizedIssue => ({
      message: '@core.marketplace/issue.document.order.invalid',
      messageParams: { ...(issue.errorParams ?? {}), template, list: String(dataset.name ?? ''), detail: issue.error },
    })));

  const unknown = datasets.flatMap(({ template, dataset }) => {
    const fields = packagedFields(pkg, dataset);
    if (!fields) return [];
    const keys = new Set([...fields.map((field) => field.key), ...AGGREGATION_ORDER_SYSTEM_KEYS]);
    return datasetOrder(dataset)
      .filter((order) => order.path !== '' && !keys.has(order.path.split('.')[0]))
      .map((order): LocalizedIssue => ({
        message: '@core.marketplace/issue.document.order.unknown',
        messageParams: { template, list: String(dataset.name ?? ''), path: order.path },
      }));
  });

  const listed = datasets.find(({ dataset }) => usesDatasetOrderList(dataset));
  const kernel = listed && !rangeExcludesBelow(pkg.manifest.kernel ?? '', DOCUMENT_DATASET_ORDER_LIST_SINCE_KERNEL)
    ? [{
        message: '@core.marketplace/issue.document.order.kernel',
        messageParams: {
          template: listed.template,
          list: String(listed.dataset.name ?? ''),
          minimum: DOCUMENT_DATASET_ORDER_LIST_SINCE_KERNEL,
        },
      }]
    : [];

  return [
    ...shape,
    ...unknown,
    ...kernel,
    ...datasetWhereFieldIssues(pkg, datasets),
    ...datasetWhereKernelIssues(pkg, datasets),
    ...longListKernelIssues(pkg, datasets),
    ...pageLayoutKernelIssues(pkg),
    ...textFormatKernelIssues(pkg),
  ];
};

/**
 * A lista longa de um modelo Markdown (#129) exige o kernel que a lê em páginas: o anterior aceita o
 * `limit` e entrega o PDF com a lista cortada em 100, que parece completo.
 */
const longListKernelIssues = (pkg: MarketplacePlugin, datasets: DeclaredDataset[]): LocalizedIssue[] => {
  const long = datasets.find(({ format, dataset }) => format === 'markdown' && isLongListDataset(dataset));
  if (!long || rangeExcludesBelow(pkg.manifest.kernel ?? '', DOCUMENT_LONG_LIST_SINCE_KERNEL)) return [];
  return [{
    message: '@core.marketplace/issue.document.long-list.kernel',
    messageParams: { template: long.template, list: String(long.dataset.name ?? ''), minimum: DOCUMENT_LONG_LIST_SINCE_KERNEL },
  }];
};

/**
 * O rodapé e o total de páginas (#129, fase 2) exigem o kernel que pagina o PDF: o anterior deixa o
 * rodapé de fora e escreve o total vazio, e o termo de encerramento sairia sem o número.
 */
const pageLayoutKernelIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const paged = (pkg.manifest.contributes ?? [])
    .filter((contribution) => contribution?.point === DOCUMENT_TEMPLATE_POINT)
    .map((contribution) => (contribution.metadata ?? {}) as Partial<DocumentTemplateSpec>)
    .find((metadata) => usesPageLayout(metadata));
  if (!paged || rangeExcludesBelow(pkg.manifest.kernel ?? '', DOCUMENT_PAGE_LAYOUT_SINCE_KERNEL)) return [];
  return [{
    message: '@core.marketplace/issue.document.page-layout.kernel',
    messageParams: { template: String(paged.key ?? ''), minimum: DOCUMENT_PAGE_LAYOUT_SINCE_KERNEL },
  }];
};

/**
 * O modelo de leiaute fixo (`format: 'text'`, #47) exige um kernel que conheça o formato: um anterior
 * o aceitaria na instalação e recusaria ao gerar, no escritório do cliente. Com `datasets`, exige o que
 * lê as listas em páginas — o anterior gera o arquivo, mas com cada lista cortada em 100, sem aviso.
 */
const textFormatKernelIssues = (pkg: MarketplacePlugin): LocalizedIssue[] => {
  const textTemplates = (pkg.manifest.contributes ?? [])
    .filter((contribution) => contribution?.point === DOCUMENT_TEMPLATE_POINT)
    .map((contribution) => contribution.metadata as { key?: unknown; format?: unknown; datasets?: unknown } | undefined)
    .filter((metadata) => metadata?.format === 'text');
  const kernel = pkg.manifest.kernel ?? '';
  const paged = textTemplates.find((metadata) => Array.isArray(metadata?.datasets) && metadata.datasets.length > 0);
  if (paged && !rangeExcludesBelow(kernel, DOCUMENT_TEXT_PAGED_SINCE_KERNEL)) {
    return [{
      message: '@core.marketplace/issue.document.text.datasets.kernel',
      messageParams: { template: String(paged.key ?? ''), minimum: DOCUMENT_TEXT_PAGED_SINCE_KERNEL },
    }];
  }
  const textTemplate = textTemplates[0];
  if (!textTemplate || rangeExcludesBelow(kernel, DOCUMENT_TEXT_SINCE_KERNEL)) return [];
  return [{
    message: '@core.marketplace/issue.document.text.kernel',
    messageParams: { template: String(textTemplate.key ?? ''), minimum: DOCUMENT_TEXT_SINCE_KERNEL },
  }];
};

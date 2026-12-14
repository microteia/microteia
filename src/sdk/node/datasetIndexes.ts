import type { MarketplacePlugin, ScreenModuleTemplate, TemplateField } from '../../domain/entities/MarketplacePlugin';
import type { DocumentDatasetPredicate, DocumentTemplateDataset } from '../../domain/schema/document/documentTemplate';
import { DOCUMENT_TEMPLATE_POINT, datasetPredicates } from '../../domain/schema/document/documentTemplate';
import { indexServesRange } from '../../domain/schema/plugin/backendRequirement';
import { packageText } from './messages';

/**
 * As listas de modelo de documento cuja faixa de datas fica em memória por falta do índice composto que
 * o próprio pacote poderia declarar (#147).
 *
 * Aviso, nunca recusa: a lista sai certa sem o índice — só lê o histórico inteiro da âncora, e passa do
 * teto de leitura anos depois, no escritório do cliente. É ali que o autor precisa saber, e é aqui que
 * ainda dá para declarar.
 *
 * A conta é a da geração (`WorkflowDocumentRecordReader` + `runRecordQuery`): a leitura que recebe a
 * faixa — a da própria lista, ou a dos pais, quando a âncora do registro passa pela referência —, as
 * igualdades que descem com ela e o campo de data da faixa. Só quando a tela dessa leitura vem no
 * pacote: a de uma dependência não é do autor, e o índice dela também não.
 */
export interface DatasetIndexFinding {
  template: string;
  list: string;
  detail: string;
}

interface IndexedRead {
  collection: string;
  equalities: string[];
  range: string;
}

const RANGE_OPS = new Set(['gte', 'gt', 'lt', 'lte']);

const fromRecord = (predicate: DocumentDatasetPredicate): boolean =>
  typeof predicate.value === 'object' && predicate.value !== null && 'field' in predicate.value;

const isEquality = (predicate: DocumentDatasetPredicate): boolean => predicate.op === 'eq' || predicate.op === 'in';

const screenOf = (pkg: MarketplacePlugin, key: unknown, sourceId?: unknown): ScreenModuleTemplate | null => {
  const screens = pkg.screens ?? [];
  const found = typeof sourceId === 'string' && sourceId !== ''
    ? screens.find((screen) => screen.sourceId === sourceId)
    : screens.find((screen) => screen.key === key);
  return found ?? null;
};

const fieldsOf = (pkg: MarketplacePlugin, screen: ScreenModuleTemplate): TemplateField[] => [
  ...screen.fields,
  ...(pkg.screenPatches ?? [])
    .filter((patch) => patch.target === screen.key || (screen.sourceId !== undefined && patch.target === screen.sourceId))
    .flatMap((patch) => patch.fields),
];

/** O campo gravado no documento como um valor só: o derivado não existe ali, e o de vários é uma lista. */
const stored = (field: TemplateField | undefined): field is TemplateField =>
  !!field && field.multi !== true && !field.logic?.derive;

/** A data comparada por igualdade vira o dia inteiro, e fica em memória como a geração a deixa. */
const storedEquality = (field: TemplateField | undefined): boolean => stored(field) && field.type !== 'date';

const storedDate = (field: TemplateField | undefined): boolean => stored(field) && field.type === 'date';

/** A leitura de UMA tela: as igualdades que descem e o primeiro campo de data com faixa. */
const readOf = (
  pkg: MarketplacePlugin,
  screen: ScreenModuleTemplate,
  predicates: readonly DocumentDatasetPredicate[],
): IndexedRead | null => {
  const fields = new Map(fieldsOf(pkg, screen).map((field) => [field.key, field]));
  const equalities = [...new Set(predicates
    .filter((predicate) => isEquality(predicate) && storedEquality(fields.get(predicate.path)))
    .map((predicate) => predicate.path))];
  const range = predicates.find((predicate) => RANGE_OPS.has(predicate.op) && storedDate(fields.get(predicate.path)));
  if (equalities.length === 0 || !range) return null;
  return { collection: screen.dataCollection ?? screen.key, equalities, range: range.path };
};

const datasetRead = (pkg: MarketplacePlugin, dataset: DocumentTemplateDataset): IndexedRead | null => {
  const list = screenOf(pkg, dataset.from, dataset.fromSourceId);
  if (!list) return null;
  const predicates = datasetPredicates(dataset).map((predicate) => ({ ...predicate, path: String(predicate.path ?? '').trim() }));
  const own = predicates.filter((predicate) => predicate.op === 'eq' && !predicate.path.includes('.'));
  const parent = predicates.filter((predicate) => predicate.op === 'eq' && predicate.path.split('.').length === 2);
  const throughParent = !own.some(fromRecord) && (parent.some(fromRecord) || (own.length === 0 && parent.length > 0));
  if (!throughParent) return readOf(pkg, list, predicates.filter((predicate) => !predicate.path.includes('.')));

  // A referência da âncora do registro decide de quem é a leitura dos pais.
  const anchor = parent.find(fromRecord) ?? parent[0];
  const reference = anchor.path.split('.')[0];
  const target = fieldsOf(pkg, list).find((field) => field.key === reference);
  const parentScreen = target?.type === 'reference' && typeof target.refEntity === 'string' ? screenOf(pkg, target.refEntity) : null;
  if (!parentScreen) return null;
  const prefix = `${reference}.`;
  return readOf(pkg, parentScreen, predicates
    .filter((predicate) => predicate.path.startsWith(prefix) && predicate.path.split('.').length === 2)
    .map((predicate) => ({ ...predicate, path: predicate.path.slice(prefix.length) })));
};

export const datasetIndexReport = (pkg: MarketplacePlugin): DatasetIndexFinding[] => {
  const describe = packageText(pkg);
  const declared = pkg.manifest.backend?.indexes ?? [];
  return (pkg.manifest.contributes ?? [])
    .filter((contribution) => contribution?.point === DOCUMENT_TEMPLATE_POINT)
    .flatMap((contribution) => {
      const metadata = (contribution.metadata ?? {}) as { key?: unknown; datasets?: unknown };
      const template = typeof metadata.key === 'string' ? metadata.key : String(contribution.id ?? '');
      const datasets = Array.isArray(metadata.datasets) ? metadata.datasets as DocumentTemplateDataset[] : [];
      return datasets.flatMap((dataset): DatasetIndexFinding[] => {
        if (!dataset || !Array.isArray(dataset.where)) return [];
        const read = datasetRead(pkg, dataset);
        if (!read || declared.some((index) => indexServesRange(index, read.collection, read.equalities, read.range))) return [];
        const list = String(dataset.name ?? '');
        const fields = [...read.equalities, read.range].map((path) => `{ fieldPath: '${path}', order: 'ASCENDING' }`).join(', ');
        return [{
          template,
          list,
          detail: describe('@core.marketplace/issue.document.where.index-missing', {
            template,
            list,
            collection: read.collection,
            range: read.range,
            index: `{ collectionGroup: '${read.collection}', queryScope: 'COLLECTION', fields: [${fields}] }`,
          }),
        }];
      });
    });
};

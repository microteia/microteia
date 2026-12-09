import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_DATASET_MAX_ROWS,
  DOCUMENT_LONG_LIST_SINCE_KERNEL,
  DOCUMENT_PDF_DATASET_MAX_ROWS,
  datasetRowCeiling,
  documentTemplateIssues,
  documentTemplateOf,
  documentTemplateContribution,
  hasLongList,
  templateOutputs,
} from './documentTemplate';
import type { DocumentTemplateDataset, DocumentTemplateSpec } from './documentTemplate';
import { packageDocumentTemplateIssues } from '../../usecases/plugins/pluginDocumentTemplates';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';

/** Issue #129: o livro com termo de abertura e de encerramento — uma lista longa num PDF só. */
const entries = (limit?: number): DocumentTemplateDataset => ({
  name: 'entries',
  from: 'entries',
  via: 'company',
  orderBy: [{ path: 'date', dir: 'asc' }],
  ...(limit === undefined ? {} : { limit }),
});

const spec = (extra: Partial<DocumentTemplateSpec> = {}): DocumentTemplateSpec => ({
  key: 'register',
  title: 'Register',
  collection: 'companies',
  format: 'markdown',
  body: '# Opening\n\n{{#each entries}}{{date}} {{amount}}\n{{/each}}\n\n<!-- pagebreak -->\n\n# Closing',
  datasets: [entries(DOCUMENT_PDF_DATASET_MAX_ROWS)],
  ...extra,
});
const errors = (extra: Partial<DocumentTemplateSpec> = {}) => documentTemplateIssues(spec(extra)).map((one) => one.error);

describe('a lista longa no PDF (#129)', () => {
  it('é o limit acima de 100 que pede a lista inteira — sem ele, ou até 100, segue a consulta única', () => {
    const markdown = { format: 'markdown' as const };
    expect(datasetRowCeiling(markdown, entries(DOCUMENT_PDF_DATASET_MAX_ROWS))).toBe(DOCUMENT_PDF_DATASET_MAX_ROWS);
    expect(datasetRowCeiling(markdown, entries(DOCUMENT_DATASET_MAX_ROWS + 1))).toBe(DOCUMENT_PDF_DATASET_MAX_ROWS);
    expect(datasetRowCeiling(markdown, entries(DOCUMENT_DATASET_MAX_ROWS))).toBe(DOCUMENT_DATASET_MAX_ROWS);
    expect(datasetRowCeiling(markdown, entries(5))).toBe(DOCUMENT_DATASET_MAX_ROWS);
    expect(datasetRowCeiling(markdown, entries())).toBe(DOCUMENT_DATASET_MAX_ROWS);
  });

  it('o Word não lê a lista longa: o modelo DOCX fica em 100 mesmo com limit maior', () => {
    expect(datasetRowCeiling({ format: 'docx' }, entries(5_000))).toBe(DOCUMENT_DATASET_MAX_ROWS);
  });

  it('o modelo com lista longa produz só PDF — e o sem ela continua com PDF e DOCX', () => {
    expect(hasLongList(spec())).toBe(true);
    expect(templateOutputs(spec())).toEqual(['pdf']);
    expect(templateOutputs(spec({ outputs: ['pdf', 'docx'] }))).toEqual(['pdf']);
    expect(templateOutputs(spec({ datasets: [entries(30)] }))).toEqual(['pdf', 'docx']);
  });

  it('é válido sem declarar outputs, e com pdf entre eles', () => {
    expect(errors()).toEqual([]);
    expect(errors({ outputs: ['pdf'] })).toEqual([]);
    expect(errors({ outputs: ['pdf', 'docx'] })).toEqual([]);
  });

  it('só DOCX declarado é recusado pelo nome da lista: o modelo não teria o que gerar', () => {
    expect(documentTemplateIssues(spec({ outputs: ['docx'] }))).toContainEqual({
      field: 'outputs',
      error: '@core.documents/template.long-list.pdf-only',
      errorParams: { name: 'entries', max: String(DOCUMENT_DATASET_MAX_ROWS) },
    });
  });

  it('o modelo já instalado sem outputs continua aparecendo — nenhuma exigência nova o descarta', () => {
    expect(documentTemplateOf(documentTemplateContribution(spec()))).not.toBeNull();
  });

  const pkg = (kernel: string, limit: number): MarketplacePlugin => ({
    manifest: {
      id: 'com.acme.books',
      kernel,
      contributes: [documentTemplateContribution(spec({ datasets: [entries(limit)] }))],
    },
  } as unknown as MarketplacePlugin);
  const messages = (kernel: string, limit: number) =>
    packageDocumentTemplateIssues(pkg(kernel, limit)).map((one) => one.message);

  it('o pacote com lista longa exige o kernel que a lê — o anterior a cortaria em 100 calado', () => {
    expect(messages('^2.168.0', 3_000)).toContain('@core.marketplace/issue.document.long-list.kernel');
    expect(messages(`^${DOCUMENT_LONG_LIST_SINCE_KERNEL}`, 3_000)).toEqual([]);
  });

  it('o limit até 100 não muda o kernel exigido', () => {
    expect(messages('^2.58.0', 30)).toEqual([]);
  });
});

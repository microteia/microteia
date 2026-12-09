import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_PAGE_LAYOUT_SINCE_KERNEL,
  documentTemplateContribution,
  documentTemplateIssues,
  documentTemplateOf,
  templateOutputs,
  usesPageLayout,
} from './documentTemplate';
import type { DocumentTemplateSpec } from './documentTemplate';
import { collectTemplatePaths, parseTemplate } from './templateGrammar';
import { packageDocumentTemplateIssues } from '../../usecases/plugins/pluginDocumentTemplates';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';

/** Issue #129, fase 2: o termo de encerramento diz quantas páginas o livro tem; o rodapé numera cada uma. */
const spec = (extra: Partial<DocumentTemplateSpec> = {}): DocumentTemplateSpec => ({
  key: 'register',
  title: 'Register',
  collection: 'companies',
  format: 'markdown',
  body: '# Opening\n\nThis register contains {{__pageCount}} pages.',
  ...extra,
});
const errors = (extra: Partial<DocumentTemplateSpec> = {}) => documentTemplateIssues(spec(extra)).map((one) => one.error);

describe('total de páginas e rodapé (#129, fase 2)', () => {
  it('o corpo que conta as páginas e o rodapé declarado dependem da paginação; o resto não', () => {
    expect(usesPageLayout(spec())).toBe(true);
    expect(usesPageLayout(spec({ body: 'Plain', footer: 'Confidential' }))).toBe(true);
    expect(usesPageLayout(spec({ body: 'Plain', footer: '   ' }))).toBe(false);
    expect(usesPageLayout(spec({ body: 'Plain' }))).toBe(false);
  });

  it('o modelo paginado produz só PDF; o comum continua com PDF e DOCX', () => {
    expect(templateOutputs(spec())).toEqual(['pdf']);
    expect(templateOutputs(spec({ body: 'Plain', footer: 'Page {{__pageNumber}}' }))).toEqual(['pdf']);
    expect(templateOutputs(spec({ body: 'Plain' }))).toEqual(['pdf', 'docx']);
  });

  it('é válido com o total no corpo e as duas marcas no rodapé', () => {
    expect(errors({ footer: 'Page {{__pageNumber}} of {{__pageCount}}' })).toEqual([]);
  });

  it('o número da página no corpo é recusado: um parágrafo não está numa página só', () => {
    expect(errors({ body: 'Page {{__pageNumber}}' })).toContain('@core.documents/template.page-number.footer-only');
  });

  it('nos formatos sem página, a marca e o rodapé são recusados pelo nome, em vez de saírem vazios', () => {
    expect(errors({ format: 'text', body: '|9999|{{__pageCount}}|' })).toContain('@core.documents/template.page-marker.pdf-only');
    expect(documentTemplateIssues(spec({ format: 'text', body: '|x|', footer: 'Page {{__pageNumber}}' })))
      .toContainEqual({ field: 'footer', error: '@core.documents/template.footer.markdown-only', errorParams: { format: 'text' } });
  });

  it('declarar só DOCX num modelo paginado é recusado: ele não teria o que gerar', () => {
    expect(errors({ outputs: ['docx'] })).toContain('@core.documents/template.page-layout.pdf-only');
    expect(errors({ outputs: ['pdf', 'docx'] })).toEqual([]);
  });

  it('o rodapé passa pela gramática: o bloco aberto é apontado no campo dele', () => {
    expect(documentTemplateIssues(spec({ footer: '{{#if paid}}Paid' })).map((one) => one.field)).toContain('footer');
  });

  it('as marcas não são caminhos do registro: nem hidratadas, nem conferidas contra a tela', () => {
    const paths = collectTemplatePaths(parseTemplate('{{__pageCount}} {{name}} {{#each entries}}{{__pageCount}}{{date}}{{/each}}').nodes);
    expect(paths.root).toEqual(['name', 'entries', 'date']);
    expect(paths.loops.get('entries')).toEqual(['date']);
  });

  it('o modelo paginado instalado aparece — a marca não o descarta', () => {
    expect(documentTemplateOf(documentTemplateContribution(spec({ footer: 'Page {{__pageNumber}}' })))).not.toBeNull();
  });

  const pkg = (kernel: string, extra: Partial<DocumentTemplateSpec>): MarketplacePlugin => ({
    manifest: { id: 'com.acme.books', kernel, contributes: [documentTemplateContribution(spec(extra))] },
  } as unknown as MarketplacePlugin);
  const messages = (kernel: string, extra: Partial<DocumentTemplateSpec> = {}) =>
    packageDocumentTemplateIssues(pkg(kernel, extra)).map((one) => one.message);

  it('o pacote paginado exige o kernel que pagina — o anterior escreveria o total vazio', () => {
    expect(messages('^2.169.0')).toContain('@core.marketplace/issue.document.page-layout.kernel');
    expect(messages('^2.169.0', { body: 'Plain', footer: 'Page {{__pageNumber}}' }))
      .toContain('@core.marketplace/issue.document.page-layout.kernel');
    expect(messages(`^${DOCUMENT_PAGE_LAYOUT_SINCE_KERNEL}`)).toEqual([]);
    expect(messages('^2.36.0', { body: 'Plain' })).toEqual([]);
  });
});

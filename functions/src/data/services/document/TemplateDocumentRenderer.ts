import {
  TEMPLATE_PAGE_COUNT,
  TEMPLATE_PAGE_NUMBER,
  TEMPLATE_PAGE_VARIABLES,
  escapeMarkdownValue,
  parseTemplate,
  renderTemplate,
  templateMentions,
} from '../../../domain/schema/document/templateGrammar';
import type { RenderIssue, TemplateEvaluator } from '../../../domain/schema/document/templateGrammar';
import type {
  DocumentRenderInput,
  IDocumentRenderer,
  RenderedDocument,
} from '../../../domain/repositories/IDocumentRenderer';
import { DocumentRenderError } from '../../../domain/repositories/IDocumentRenderer';
import { markdownToBlocks } from './markdownBlocks';
import { blocksToPdf } from './blocksToPdf';
import type { PdfFooter } from './blocksToPdf';
import { blocksToDocx } from './blocksToDocx';
import { docxTemplateText, renderDocxTemplate } from './renderDocxTemplate';
import type { DocumentTemplateSpec } from '../../../domain/schema/document/documentTemplate';
import { bodyPageMarkers, textDocumentContent, usesPageLayout } from '../../../domain/schema/document/documentTemplate';

const PDF = 'application/pdf';
const TEXT_TYPES: Record<string, string> = { txt: 'text/plain', xml: 'application/xml' };
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/**
 * Quantas vezes o PDF pode ser paginado para escrever o próprio total. A primeira mede; a segunda
 * escreve o número; a terceira só existe quando escrever o número mudou a quebra de alguma página.
 * Que mude de novo, e nada é gerado: um termo com o total errado é pior que nenhum.
 */
const PAGE_COUNT_PASSES = 3;

/** Uma marca de paginação num formato sem páginas não sai vazia: o modelo é recusado pelo nome. */
const refusePageMarkers = (text: string, format: string): void => {
  if (templateMentions(text, TEMPLATE_PAGE_VARIABLES).size > 0) {
    throw new DocumentRenderError('@core.documents/template.page-marker.pdf-only', { format });
  }
};

/**
 * O rodapé de cada página, na mesma gramática e em texto puro, com o número da página e o total. A
 * expressão que falha falha igual em toda página: o problema volta UMA vez, não trezentas.
 */
const pdfFooter = (
  template: DocumentTemplateSpec,
  scope: Record<string, unknown>,
  evaluate: TemplateEvaluator,
  issues: Map<string, RenderIssue>,
): PdfFooter | undefined => {
  if (!template.footer?.trim()) return undefined;
  const nodes = parseTemplate(template.footer).nodes;
  return (pageNumber, pageCount) => {
    const merged = renderTemplate(nodes, { ...scope, [TEMPLATE_PAGE_NUMBER]: pageNumber, [TEMPLATE_PAGE_COUNT]: pageCount }, { evaluate });
    merged.issues.forEach((issue) => issues.set(`${issue.expression}\u0000${issue.detail}`, issue));
    return merged.text.trim() || null;
  };
};

/**
 * Markdown → PDF ou DOCX, pelo modelo neutro de blocos; DOCX → DOCX, pelo docxtemplater. Nos dois a
 * gramática é a mesma, e no Markdown o valor mesclado é escapado: o dado entra como TEXTO, nunca como
 * marcação.
 */
export class TemplateDocumentRenderer implements IDocumentRenderer {
  templateText(template: DocumentRenderInput['template']): string {
    return template.format === 'docx'
      ? docxTemplateText(Buffer.from(template.content ?? '', 'base64'))
      : template.body ?? '';
  }

  async render(input: DocumentRenderInput): Promise<RenderedDocument> {
    const { template, output } = input;

    if (template.format === 'text') {
      const type = TEXT_TYPES[output];
      if (!type) {
        throw new DocumentRenderError('@core.documents/render.output-unsupported', { format: template.format, output });
      }
      refusePageMarkers(template.body ?? '', template.format);
      // Sem `write`: o valor mesclado é escrito como está — num arquivo de leiaute não há marcação a
      // proteger, e escapar um `*` ou um `|` mudaria o dado que a outra ponta lê.
      const merged = renderTemplate(parseTemplate(template.body ?? '').nodes, input.scope, { evaluate: input.evaluate });
      const latin1 = template.encoding === 'latin1';
      const text = textDocumentContent(merged.text, { encoding: template.encoding, lineEnding: template.lineEnding });
      return {
        data: Buffer.from(text, latin1 ? 'latin1' : 'utf8'),
        contentType: `${type}; charset=${latin1 ? 'iso-8859-1' : 'utf-8'}`,
        extension: output,
        issues: merged.issues,
      };
    }

    if (template.format === 'docx') {
      if (output !== 'docx') {
        throw new DocumentRenderError('@core.documents/render.output-unsupported', { format: template.format, output });
      }
      const content = Buffer.from(template.content ?? '', 'base64');
      refusePageMarkers(docxTemplateText(content), template.format);
      const rendered = renderDocxTemplate(content, input.scope, input.evaluate);
      return { data: rendered.data, contentType: DOCX, extension: 'docx', issues: rendered.issues };
    }

    const nodes = parseTemplate(template.body ?? '').nodes;
    const merge = (scope: Record<string, unknown>) =>
      renderTemplate(nodes, scope, { evaluate: input.evaluate, write: escapeMarkdownValue });

    if (output !== 'pdf') {
      if (usesPageLayout(template)) throw new DocumentRenderError('@core.documents/render.page-layout-pdf-only');
      const merged = merge(input.scope);
      const data = await blocksToDocx(markdownToBlocks(merged.text), template.title);
      return { data, contentType: DOCX, extension: 'docx', issues: merged.issues };
    }

    const counts = bodyPageMarkers(template).has(TEMPLATE_PAGE_COUNT);
    const footerIssues = new Map<string, RenderIssue>();
    const footer = pdfFooter(template, input.scope, input.evaluate, footerIssues);
    let written = 0;
    let previous = 0;
    for (let pass = 1; pass <= PAGE_COUNT_PASSES; pass += 1) {
      const merged = merge(counts ? { ...input.scope, [TEMPLATE_PAGE_COUNT]: written } : input.scope);
      const laid = await blocksToPdf(markdownToBlocks(merged.text), template.title, footer);
      if (!counts || laid.pageCount === written) {
        return { data: laid.data, contentType: PDF, extension: 'pdf', issues: [...merged.issues, ...footerIssues.values()] };
      }
      previous = written;
      written = laid.pageCount;
    }
    throw new DocumentRenderError('@core.documents/render.page-count-unstable', {
      count: String(previous),
      next: String(written),
    });
  }
}

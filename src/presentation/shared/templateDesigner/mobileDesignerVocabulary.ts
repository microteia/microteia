import {
  DEFAULT_MOBILE_CARD_BODY,
  MOBILE_CARD_EXCLUDED_NODE_TYPES,
  defaultMobileDetailBody,
} from '../../../domain/schema/ui/mobileTemplate';
import { CARD_TEMPLATE_MAX_DEPTH, CARD_TEMPLATE_MAX_NODES } from '../../../domain/schema/ui/cardTemplate';
import type { TemplateNodeSpec, TemplatePropertySpec, TemplateVocabulary } from './templateVocabulary';
import { CARD_DESIGNER_VOCABULARY } from './cardDesignerVocabulary';
import { ALIGN_OPTIONS, TEXT_SIZE_OPTIONS, enumProperty, hiddenWhenProperty, sharedNodeSpecs } from './templateDesignerParts';

/**
 * Os vocabulários dos desenhos do celular (`mobile.card` e `mobile.detail`) para o designer visual. O cartão é
 * o da listagem sem as ações, que lá ficam na barra do registro; o registro arranja só os dados.
 * `mobileDesignerVocabulary.test.ts` confere os dois contra a DSL.
 */

const HIDDEN_WHEN = hiddenWhenProperty('@core.records/mobile.designer.hidden-when.hint');
const shared = sharedNodeSpecs(HIDDEN_WHEN);

const copy = (body: readonly unknown[]): unknown[] => JSON.parse(JSON.stringify(body)) as unknown[];

export const MOBILE_CARD_DESIGNER_VOCABULARY: TemplateVocabulary = {
  ...CARD_DESIGNER_VOCABULARY,
  nodes: CARD_DESIGNER_VOCABULARY.nodes.filter((spec) => !(MOBILE_CARD_EXCLUDED_NODE_TYPES as readonly string[]).includes(spec.type)),
  defaultBody: () => copy(DEFAULT_MOBILE_CARD_BODY),
  issueRoot: 'mobile.card',
};

/** No registro aberto o valor é lido, e não passado de olhos: o tamanho padrão é o do texto, um acima do cartão. */
const READING_FIELD: TemplateNodeSpec = {
  ...shared.field,
  properties: shared.field.properties.map((property): TemplatePropertySpec => (property.key === 'size'
    ? enumProperty('size', '@core.records/template-designer.property.size', TEXT_SIZE_OPTIONS, 'md')
    : property)),
};

/** Numa linha de campos com rótulo, o que se compara é o topo: centralizada, o valor de duas linhas desceria o rótulo vizinho. */
const READING_ROW: TemplateNodeSpec = {
  ...shared.row,
  properties: shared.row.properties.map((property): TemplatePropertySpec => (property.key === 'align'
    ? enumProperty('align', '@core.records/template-designer.property.align', ALIGN_OPTIONS, 'start')
    : property)),
};

/** O ponto de partida são os campos DESTA tela, e por isso o vocabulário do registro é montado com eles. */
export const mobileDetailDesignerVocabulary = (
  fields: readonly { key: string; section?: string | null }[],
): TemplateVocabulary => ({
  rootLabel: '@core.records/mobile.designer.root.detail',
  nodes: [READING_FIELD, shared.text, shared.icon, shared.section, READING_ROW, shared.stack, shared.spacer, shared.divider],
  rootProperties: [],
  fieldNode: (field) => ({ type: 'field', field, label: true }),
  defaultBody: () => copy(defaultMobileDetailBody(fields)),
  rootDepth: 2,
  maxDepth: CARD_TEMPLATE_MAX_DEPTH,
  maxNodes: CARD_TEMPLATE_MAX_NODES,
  issueRoot: 'mobile.detail',
  bodyKey: 'body',
});

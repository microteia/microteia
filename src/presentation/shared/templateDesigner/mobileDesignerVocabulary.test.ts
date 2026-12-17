import { describe, expect, it } from 'vitest';
import {
  CARD_ALIGNS,
  CARD_FIELD_VARIANTS,
  CARD_GAPS,
  CARD_JUSTIFIES,
  CARD_NODE_TYPES,
  CARD_TEXT_SIZES,
  CARD_TONES,
  CARD_WIDTHS,
  isCardContainerType,
} from '../../../domain/schema/ui/cardTemplate';
import {
  DEFAULT_MOBILE_CARD_BODY,
  MOBILE_CARD_EXCLUDED_NODE_TYPES,
  MOBILE_DETAIL_NODE_TYPES,
  defaultMobileDetailBody,
  isMobileDetailContainerType,
} from '../../../domain/schema/ui/mobileTemplate';
import { mobileTemplateIssues } from '../../../domain/schema/ui/mobileTemplateIssues';
import { MOBILE_CARD_DESIGNER_VOCABULARY, mobileDetailDesignerVocabulary } from './mobileDesignerVocabulary';
import { vocabularyNode } from './templateVocabulary';
import type { TemplateVocabulary } from './templateVocabulary';

const SCHEMA_ENUMS: Record<string, Record<string, readonly string[]>> = {
  row: { gap: CARD_GAPS, align: CARD_ALIGNS, justify: CARD_JUSTIFIES },
  stack: { gap: CARD_GAPS },
  section: { gap: CARD_GAPS },
  avatar: { size: CARD_WIDTHS },
  title: { size: CARD_TEXT_SIZES },
  field: { variant: CARD_FIELD_VARIANTS, size: CARD_TEXT_SIZES },
  text: { tone: CARD_TONES, size: CARD_TEXT_SIZES },
  icon: { tone: CARD_TONES },
};

const fields = [{ key: 'status', type: 'select' }, { key: 'amount', type: 'currency', section: 'Valores' }];

const SURFACES: Array<{
  name: 'card' | 'detail';
  vocabulary: TemplateVocabulary;
  types: readonly string[];
  isContainer: (type: unknown) => boolean;
}> = [
  {
    name: 'card',
    vocabulary: MOBILE_CARD_DESIGNER_VOCABULARY,
    types: CARD_NODE_TYPES.filter((type) => !MOBILE_CARD_EXCLUDED_NODE_TYPES.includes(type)),
    isContainer: isCardContainerType,
  },
  {
    name: 'detail',
    vocabulary: mobileDetailDesignerVocabulary(fields),
    types: MOBILE_DETAIL_NODE_TYPES,
    isContainer: isMobileDetailContainerType,
  },
];

describe.each(SURFACES)('mobileDesignerVocabulary — $name', ({ name, vocabulary, types, isContainer }) => {
  it('descreve exatamente os nós que esta superfície aceita, e os contêineres dela', () => {
    expect(vocabulary.nodes.map((spec) => spec.type).sort()).toEqual([...types].sort());
    for (const spec of vocabulary.nodes) expect(!!spec.container, spec.type).toBe(isContainer(spec.type));
  });

  it('oferece, em cada lista, exatamente as opções que a DSL aceita — e um padrão entre elas', () => {
    for (const spec of vocabulary.nodes) {
      const enums = spec.properties.filter((property) => property.kind === 'enum');
      expect(enums.map((property) => property.key).sort(), spec.type).toEqual(Object.keys(SCHEMA_ENUMS[spec.type] ?? {}).sort());
      for (const property of enums) {
        const values = property.options.map((entry) => entry.value);
        expect(values, `${spec.type}.${property.key}`).toEqual([...SCHEMA_ENUMS[spec.type][property.key]]);
        expect(values).toContain(property.defaultValue);
      }
    }
  });

  it('todo nó da paleta passa no portão — salvo o texto, que só a pessoa escreve', () => {
    for (const spec of vocabulary.nodes) {
      const node = spec.type === 'field' ? vocabulary.fieldNode?.('status') : spec.create();
      const body = spec.container ? [{ ...node, children: [{ type: 'field', field: 'status' }] }] : [node];
      const wheres = mobileTemplateIssues({ [name]: { body } }, fields).map((issue) => issue.messageParams.where);
      expect(wheres, spec.type).toEqual(spec.type === 'text' ? [`mobile.${name}.body[0].text`] : []);
    }
  });

  it('aponta os problemas no prefixo que o portão usa para esta superfície', () => {
    expect(vocabulary.issueRoot).toBe(`mobile.${name}`);
  });
});

describe('mobileDesignerVocabulary — pontos de partida', () => {
  it('o cartão parte do padrão sem as ações, e o registro, dos campos da tela', () => {
    expect(MOBILE_CARD_DESIGNER_VOCABULARY.defaultBody()).toEqual(DEFAULT_MOBILE_CARD_BODY);
    expect(MOBILE_CARD_DESIGNER_VOCABULARY.defaultBody()).not.toBe(DEFAULT_MOBILE_CARD_BODY);
    expect(mobileDetailDesignerVocabulary(fields).defaultBody()).toEqual(defaultMobileDetailBody(fields));
  });

  it('o tamanho e o alinhamento que o registro usa sem dizer são os que o designer diz serem o padrão', () => {
    const property = (type: string, key: string) =>
      vocabularyNode(mobileDetailDesignerVocabulary(fields), type)?.properties.find((one) => one.key === key);
    expect(property('field', 'size')).toMatchObject({ kind: 'enum', defaultValue: 'md' });
    expect(property('row', 'align')).toMatchObject({ kind: 'enum', defaultValue: 'start' });
  });
});

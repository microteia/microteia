import { describe, expect, it } from 'vitest';
import { CARD_TEMPLATE_MAX_NODES } from './cardTemplate';
import { DEFAULT_MOBILE_CARD_BODY, defaultMobileDetailBody, readMobileCard, readMobileDetail } from './mobileTemplate';
import type { MobileDetailNode } from './mobileTemplate';
import { mobileTemplateIssues } from './mobileTemplateIssues';
import { mergeMobileScreen, readMobileScreen } from './mobileScreen';

const fields = [{ key: 'name', type: 'text' }, { key: 'status', type: 'select' }];
const found = (mobile: unknown) => mobileTemplateIssues(mobile, fields).map((one) => [one.message.split('/')[1], one.messageParams.where]);

describe('mobileTemplateIssues', () => {
  it('a ausência e o desenho certo passam', () => {
    expect(found({ enabled: true })).toEqual([]);
    expect(found({ enabled: true, card: null, detail: null })).toEqual([]);
    expect(found({
      card: { accent: { field: 'status' }, body: [{ type: 'title' }, { type: 'field', field: 'status', variant: 'badge' }] },
      detail: { body: [{ type: 'section', title: 'Dados', children: [{ type: 'row', children: [{ type: 'field', field: 'name', label: true }] }] }] },
    })).toEqual([]);
  });

  it('os pontos de partida passam no portão', () => {
    expect(found({
      card: { body: DEFAULT_MOBILE_CARD_BODY },
      detail: { body: defaultMobileDetailBody([{ key: 'name' }, { key: 'status', section: 'Andamento' }]) },
    })).toEqual([]);
  });

  it('o desenho sem corpo é recusado: o kernel mostraria o padrão sem dizer nada', () => {
    expect(found({ card: {}, detail: { body: [] } })).toEqual([
      ['mobile.issue.template', 'mobile.card'],
      ['mobile.issue.template', 'mobile.detail'],
    ]);
  });

  it('o cartão do celular não tem arranjo nem ações', () => {
    expect(found({ card: { layout: 'grid', minWidth: 'lg', body: [{ type: 'title' }] } })).toEqual([
      ['mobile.issue.card-arrangement', 'mobile.card.layout'],
      ['mobile.issue.card-arrangement', 'mobile.card.minWidth'],
    ]);
    expect(found({ card: { body: [{ type: 'row', children: [{ type: 'actions' }] }] } }))
      .toEqual([['mobile.issue.card-node', 'mobile.card.body[0].children[0].type']]);
  });

  it('o registro recusa, com o motivo, o nó que repetiria o que a casca já mostra', () => {
    expect(found({ detail: { body: [{ type: 'title' }, { type: 'section', children: [{ type: 'tags' }] }] } })).toEqual([
      ['mobile.issue.detail-node', 'mobile.detail.body[0].type'],
      ['mobile.issue.detail-node', 'mobile.detail.body[1].children[0].type'],
    ]);
  });

  it('nó desconhecido, campo que a tela não tem e expressão errada dizem onde estão', () => {
    expect(found({ detail: { body: [
      { type: 'chart' },
      { type: 'section', children: [{ type: 'field', field: 'ghost' }] },
      { type: 'field', field: 'name', hiddenWhen: 'status ==' },
    ] } })).toEqual([
      ['card-template.issue.node-type', 'mobile.detail.body[0].type'],
      ['card-template.issue.field-unknown', 'mobile.detail.body[1].children[0].field'],
      ['card-template.issue.expression', 'mobile.detail.body[2].hiddenWhen'],
    ]);
  });
});

describe('a leitura do desenho gravado', () => {
  it('descarta o que não entende e fica com o resto', () => {
    expect(readMobileDetail({ body: [{ type: 'title' }, { type: 'section', children: [{ type: 'field', field: 'name' }, { type: 'actions' }] }] }))
      .toEqual({ body: [{ type: 'section', children: [{ type: 'field', field: 'name' }] }] });
    expect(readMobileDetail({ body: [{ type: 'title' }] })).toBeUndefined();
    expect(readMobileDetail('x')).toBeUndefined();
  });

  it('o cartão sem corpo não é desenho, e o arranjo não passa', () => {
    expect(readMobileCard({ layout: 'grid' })).toBeUndefined();
    expect(readMobileCard({ layout: 'grid', body: [{ type: 'title' }] })).toEqual({ body: [{ type: 'title' }] });
  });

  it('os dois atravessam a leitura da declaração', () => {
    const mobile = { enabled: true, card: { body: [{ type: 'title' }] }, detail: { body: [{ type: 'field', field: 'name' }] } };
    expect(readMobileScreen(mobile)).toEqual(mobile);
  });
});

describe('o desenho na atualização da extensão', () => {
  const card = (field: string) => ({ body: [{ type: 'field' as const, field }] });

  it('o que a versão nova declara vence; a que não declara nenhum mantém o do escritório', () => {
    expect(mergeMobileScreen({ enabled: true, card: card('novo') }, { enabled: false, card: card('meu'), detail: card('meu') }))
      .toEqual({ enabled: false, card: card('novo'), detail: card('meu') });
  });
});

describe('defaultMobileDetailBody', () => {
  it('abre uma seção por seção do formulário, na ordem', () => {
    expect(defaultMobileDetailBody([{ key: 'a' }, { key: 'b' }, { key: 'c', section: 'Valores' }])).toEqual([
      { type: 'section', children: [{ type: 'field', field: 'a', label: true }, { type: 'field', field: 'b', label: true }] },
      { type: 'section', title: 'Valores', children: [{ type: 'field', field: 'c', label: true }] },
    ]);
  });

  it('para no teto de nós: o que sobra fica em "Todos os campos"', () => {
    const count = (nodes: readonly MobileDetailNode[]): number =>
      nodes.reduce((total, node) => total + 1 + ('children' in node ? count(node.children) : 0), 0);
    const many = Array.from({ length: CARD_TEMPLATE_MAX_NODES * 2 }, (_, index) => ({ key: `f${index}`, section: `s${index}` }));
    expect(count(defaultMobileDetailBody(many))).toBeLessThanOrEqual(CARD_TEMPLATE_MAX_NODES);
  });
});

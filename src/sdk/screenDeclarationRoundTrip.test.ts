import { describe, expect, it } from 'vitest';
import { validatePluginPackage } from './validate';
import { buildPackage } from '../domain/usecases/plugins/packageBuilder';
import { serializePackage, parsePackage } from '../domain/usecases/plugins/packageSerialization';
import { buildScreenKeyMap, materializeScreen } from '../domain/usecases/plugins/screenModule';
import type { ScreenDefinition } from '../domain/entities';

/**
 * Uma propriedade de tela só existe para o escritório se atravessar o ciclo inteiro: a tela viva vira
 * template no empacotamento, o pacote passa pela porta de validação, e a instalação a materializa de
 * volta. Cada passo copia propriedade por propriedade, e a que um deles esquece some calada.
 */
const now = new Date('2026-10-10T00:00:00Z');

const intimacoes: ScreenDefinition = {
  id: 'intimacoes', tenantId: 't1', origin: 'design',
  titleSingular: 'Intimação', titlePlural: 'Intimações', icon: 'mail',
  fields: [{ key: 'titulo', label: 'Título', type: 'text', required: true, order: 0, origin: 'design' }],
  titleFieldKey: 'titulo', hasNotes: false, hasDocuments: false, hasTags: false,
  listActions: [], viewActionIds: [], cardActionIds: [],
  ownerPluginId: null, managed: null, sidebarOrder: 0, enabled: true,
  hideRecordsFromCommandPalette: true,
  createdAt: now, createdBy: 'u1', updatedAt: now,
};

const roundTrip = (screen: ScreenDefinition) => {
  const pkg = buildPackage({
    manifest: { id: 'com.example.ingest', version: '1.0.0', kernel: '^2.25.0', name: 'Ingest' },
    summary: 'Coleção enchida por ingestão automática.',
    screens: [screen], actions: [], workflows: [], scripts: [],
  });
  const parsed = parsePackage(serializePackage(pkg));
  if (!parsed.ok) throw new Error('o pacote serializado não voltou');
  const templates = parsed.package.screens ?? [];
  const { input } = materializeScreen(templates[0], 'com.example.ingest', buildScreenKeyMap(templates), 'u1');
  return { issues: validatePluginPackage(parsed.package), template: templates[0], input };
};

describe('hideRecordsFromCommandPalette atravessa build → validate → install', () => {
  it('declarada, chega ao template, passa na validação e chega à tela instalada', () => {
    const { issues, template, input } = roundTrip(intimacoes);
    expect(issues).toEqual([]);
    expect(template.hideRecordsFromCommandPalette).toBe(true);
    expect(input.hideRecordsFromCommandPalette).toBe(true);
  });

  it('ausente, não aparece no pacote e a tela instalada se comporta como antes', () => {
    const { template, input } = roundTrip({ ...intimacoes, hideRecordsFromCommandPalette: null });
    expect('hideRecordsFromCommandPalette' in template).toBe(false);
    expect(input.hideRecordsFromCommandPalette).toBe(false);
  });
});

describe('cardTemplate atravessa build → validate → install', () => {
  const comCartao: ScreenDefinition = {
    ...intimacoes,
    hideRecordsFromCommandPalette: null,
    cardTemplate: {
      layout: 'list',
      accent: { field: 'situacao' },
      body: [
        { type: 'row', justify: 'between', children: [{ type: 'title' }, { type: 'field', field: 'situacao', variant: 'badge' }] },
        { type: 'actions', include: ['copyLink'] },
      ],
    },
    fields: [
      ...intimacoes.fields,
      { key: 'situacao', label: 'Situação', type: 'select', required: false, order: 1, origin: 'design', options: [{ key: 'nova', label: 'Nova' }] },
    ],
  };

  it('declarado, chega ao template intacto, passa na validação e chega à tela instalada', () => {
    const { issues, template, input } = roundTrip(comCartao);
    expect(issues).toEqual([]);
    expect(template.cardTemplate).toEqual(comCartao.cardTemplate);
    expect(input.cardTemplate).toEqual(comCartao.cardTemplate);
  });

  it('ausente, não aparece no pacote e a tela instalada fica com o cartão padrão', () => {
    const { template, input } = roundTrip({ ...comCartao, cardTemplate: null });
    expect('cardTemplate' in template).toBe(false);
    expect(input.cardTemplate).toBeNull();
  });

  it('o portão do pacote recusa campo que a tela não tem, com o caminho dentro da tela', () => {
    const { issues } = roundTrip({ ...comCartao, cardTemplate: { body: [{ type: 'field', field: 'inexistente' }] } });
    expect(issues).toContainEqual(expect.objectContaining({
      message: '@core.records/card-template.issue.field-unknown',
      messageParams: expect.objectContaining({ where: 'screens[0].cardTemplate.body[0].field', field: 'inexistente' }),
    }));
  });
});

describe('mobile atravessa build → validate → install', () => {
  const noCelular: ScreenDefinition = { ...intimacoes, hideRecordsFromCommandPalette: null, mobile: { enabled: true, order: 2 } };

  it('declarada, chega ao template, passa na validação e chega à tela instalada', () => {
    const { issues, template, input } = roundTrip(noCelular);
    expect(issues).toEqual([]);
    expect(template.mobile).toEqual({ enabled: true, order: 2 });
    expect(input.mobile).toEqual({ enabled: true, order: 2 });
  });

  it('os desenhos do celular chegam inteiros à tela instalada', () => {
    const mobile: ScreenDefinition['mobile'] = {
      enabled: true,
      card: { body: [{ type: 'title' }] },
      detail: { body: [{ type: 'section', children: [{ type: 'field', field: intimacoes.fields[0].key, label: true, size: 'xl' }] }] },
    };
    const { issues, template, input } = roundTrip({ ...noCelular, mobile });
    expect(issues).toEqual([]);
    expect(template.mobile).toEqual(mobile);
    expect(input.mobile).toEqual(mobile);
  });

  it('criar no celular chega à tela instalada, e a lista sem o obrigatório é recusada na validação', () => {
    const mobile: ScreenDefinition['mobile'] = { enabled: true, create: { fields: ['titulo'] } };
    const { issues, template, input } = roundTrip({ ...noCelular, mobile });
    expect(issues).toEqual([]);
    expect(template.mobile).toEqual(mobile);
    expect(input.mobile).toEqual(mobile);
    const semObrigatorio = roundTrip({ ...noCelular, fields: [...noCelular.fields, { key: 'nota', label: 'Nota', type: 'text', required: false, order: 1, origin: 'design' }], mobile: { enabled: true, create: { fields: ['nota'] } } });
    expect(semObrigatorio.issues.map((one) => one.message)).toContain('@core.records/mobile.issue.create-required');
  });

  it('ausente, não aparece no pacote e a tela instalada fica fora do menu do celular', () => {
    const { template, input } = roundTrip({ ...noCelular, mobile: null });
    expect('mobile' in template).toBe(false);
    expect(input.mobile).toBeNull();
  });

  it('o portão do pacote recusa a declaração malformada', () => {
    const { issues } = roundTrip({ ...noCelular, mobile: { enabled: 'yes' } as unknown as ScreenDefinition['mobile'] });
    expect(issues).toContainEqual(expect.objectContaining({
      message: '@core.records/mobile.issue.enabled',
      messageParams: { where: 'screens[0].mobile.enabled' },
    }));
  });
});

describe('portal.template atravessa build → validate → install', () => {
  const template = {
    card: { layout: 'grid' as const, body: [{ type: 'field' as const, field: 'titulo', variant: 'strong' as const, size: 'xl' as const }] },
    detail: { body: [{ type: 'section' as const, title: 'Resumo', children: [{ type: 'fields' as const }] }, { type: 'edit' as const }] },
  };
  const comDesenhoNoPortal: ScreenDefinition = {
    ...intimacoes,
    hideRecordsFromCommandPalette: null,
    portal: { subject: 'self', fields: ['titulo'], documents: false, template },
  };

  it('declarado, chega ao template do pacote, passa na validação e chega à tela instalada', () => {
    const { issues, template: packaged, input } = roundTrip(comDesenhoNoPortal);
    expect(issues).toEqual([]);
    expect(packaged.portal?.template).toEqual(template);
    expect(input.portal?.template).toEqual(template);
  });

  it('o portão do pacote recusa o campo que não sai do escritório', () => {
    const { issues } = roundTrip({
      ...comDesenhoNoPortal,
      portal: { subject: 'self', fields: [], documents: false, template: { detail: { body: [{ type: 'field', field: 'titulo' }] } } },
    });
    expect(issues).toContainEqual(expect.objectContaining({
      message: '@core.records/portal-template.issue.field-unexposed',
      messageParams: expect.objectContaining({ where: 'screens[0].portal.template.detail.body[0].field', field: 'titulo' }),
    }));
  });
});

describe('rollups atravessam build → validate → install (#62)', () => {
  const lancamentos: ScreenDefinition = {
    ...intimacoes,
    id: 'lancamentos',
    hideRecordsFromCommandPalette: null,
    fields: [
      { key: 'conta', label: 'Conta', type: 'text', required: true, order: 0, origin: 'design' },
      { key: 'valor', label: 'Valor', type: 'currency', required: true, order: 1, origin: 'design' },
    ],
    titleFieldKey: 'conta',
    rollups: [{ name: 'por-conta', groupBy: ['conta'], measures: [{ key: 'valor', op: 'sum', field: 'valor' }] }],
  };
  const build = (kernel: string) => {
    const pkg = buildPackage({
      manifest: { id: 'com.example.ledger', version: '1.0.0', kernel, name: 'Ledger' },
      summary: 'Lançamentos com totais por conta.',
      screens: [lancamentos], actions: [], workflows: [], scripts: [],
    });
    const parsed = parsePackage(serializePackage(pkg));
    if (!parsed.ok) throw new Error('o pacote serializado não voltou');
    const templates = parsed.package.screens ?? [];
    const { input } = materializeScreen(templates[0], 'com.example.ledger', buildScreenKeyMap(templates), 'u1');
    return { issues: validatePluginPackage(parsed.package), template: templates[0], input };
  };

  it('declarados, chegam ao template, passam na validação e chegam à tela instalada', () => {
    const { issues, template, input } = build('^2.157.0');
    expect(issues).toEqual([]);
    expect(template.rollups).toEqual(lancamentos.rollups);
    expect(input.rollups).toEqual(lancamentos.rollups);
  });

  it('com um kernel que ainda não os mantém, o pacote é recusado', () => {
    expect(build('^2.25.0').issues.map((issue) => issue.message)).toContain('@core.marketplace/issue.rollup.kernel');
  });
});

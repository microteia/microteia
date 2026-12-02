import { describe, expect, it } from 'vitest';
import type { FieldDefinition } from '../entities/entitySchemas';
import { createSchemaContext } from './pathResolver';
import type { SchemaScreen } from './pathResolver';
import {
  applyDerivedFields,
  collectDerivedFieldKeys,
  computeFieldValues,
  deriveFieldValues,
  formatAndValidateRecord,
  tableMentionsBusinessDays,
} from './recordRules';
import { businessCalendarOf, createBusinessCalendarSet } from './time/businessDays';
import { withAmbientBusinessCalendars } from './time/businessDaysGate';
import { BR_FIELD_RULE_PRESETS } from '../../plugins/marketplace/brasil';

const field = (overrides: Partial<FieldDefinition> & Pick<FieldDefinition, 'key' | 'label'>): FieldDefinition => ({
  origin: 'design',
  type: 'text',
  required: false,
  order: 0,
  ...overrides,
});

/**
 * Pessoa é declarada por extensão: máscara, formatação e validação (inclusive o dígito verificador
 * do CPF) vêm da TELA, e valem igual na gravação por automação — que é o que este arquivo cobre.
 */
const screens: SchemaScreen[] = [
  {
    id: 'pessoas',
    collection: 'persons',
    titleSingular: 'Pessoa',
    titleFieldKey: 'name',
    fields: [
      field({ key: 'name', label: 'Nome' }),
      field({
        key: 'cpf',
        label: 'CPF',
        type: 'masked',
        mask: 'cpf',
        rules: { format: { preset: 'digits' }, validate: { check: 'cpf' } },
      }),
      field({
        key: 'address.zipCode',
        label: 'CEP',
        type: 'masked',
        mask: 'cep',
        rules: { format: { preset: 'digits' }, validate: { pattern: '^\\d{8}$', message: 'CEP deve ter 8 dígitos' } },
      }),
      field({ key: 'address.street', label: 'Rua' }),
      field({
        key: 'registro',
        label: 'Registro OAB',
        rules: {
          format: { preset: 'upper' },
          validate: { pattern: '^[A-Z]{2}\\d{6}$', message: 'Use UF + 6 dígitos' },
        },
      }),
    ],
  },
  {
    id: 'audiencias',
    titleSingular: 'Audiência',
    titleFieldKey: 'title',
    fields: [
      field({ key: 'protocolo', label: 'Protocolo', rules: { format: { preset: 'digits' } } }),
      field({ key: 'obs', label: 'Observação' }),
      field({ key: 'data', label: 'Data da audiência', type: 'date' }),
      field({ key: 'sala', label: 'Sala', type: 'number' }),
      field({ key: 'virtual', label: 'Virtual', type: 'checkbox' }),
    ],
  },
];

// O escritório tem a extensão do Brasil instalada — é dela que vêm CPF e CEP.
const ctx = createSchemaContext(screens, [], [], BR_FIELD_RULE_PRESETS);

describe('formatAndValidateRecord — campos nativos', () => {
  it('formata e valida um campo nativo com regra', () => {
    const outcome = formatAndValidateRecord(ctx, 'persons', { cpf: '529.982.247-25', name: 'Ana' });
    expect(outcome.data).toEqual({ cpf: '52998224725', name: 'Ana' });
    expect(outcome.issues).toHaveLength(0);
  });

  it('reprova um CPF com dígito verificador inválido', () => {
    const outcome = formatAndValidateRecord(ctx, 'persons', { cpf: '11111111111' });
    expect(outcome.issues).toEqual([
      { path: 'cpf', label: 'CPF', error: 'CPF inválido' },
    ]);
  });

  it('nunca reprova campo vazio ou ausente', () => {
    expect(formatAndValidateRecord(ctx, 'persons', { cpf: '' }).issues).toHaveLength(0);
    expect(formatAndValidateRecord(ctx, 'persons', { cpf: null }).issues).toHaveLength(0);
    expect(formatAndValidateRecord(ctx, 'persons', { name: 'Ana' }).issues).toHaveLength(0);
  });

  it('alcança campo dentro de objeto aninhado', () => {
    const outcome = formatAndValidateRecord(ctx, 'persons', {
      address: { street: 'Rua A', zipCode: '01310-100' },
    });
    expect(outcome.data).toEqual({ address: { street: 'Rua A', zipCode: '01310100' } });
    expect(outcome.issues).toHaveLength(0);
  });

  it('preserva intactas as folhas sem regra', () => {
    const data = { notes: '  espaços  ', tagIds: ['a', 'b'], status: 'Ativo' };
    const outcome = formatAndValidateRecord(ctx, 'persons', data);
    expect(outcome.data).toEqual(data);
    expect(outcome.issues).toHaveLength(0);
  });
});

describe('formatAndValidateRecord — campos dinâmicos', () => {
  it('aplica regras de campo declarado pelo tenant numa entidade fixa', () => {
    const outcome = formatAndValidateRecord(ctx, 'persons', {
      registro: 'sp123456',
    });
    expect(outcome.data).toEqual({ registro: 'SP123456' });
    expect(outcome.issues).toHaveLength(0);
  });

  it('reprova campo dinâmico fora do padrão', () => {
    const outcome = formatAndValidateRecord(ctx, 'persons', {
      registro: 'sp12',
    });
    expect(outcome.issues).toEqual([
      { path: 'registro', label: 'Registro OAB', error: 'Use UF + 6 dígitos' },
    ]);
  });

  it('aplica regras numa tela do Form Design', () => {
    const outcome = formatAndValidateRecord(ctx, 'audiencias', {
      protocolo: 'nº 12.345', obs: 'manter',
    });
    expect(outcome.data).toEqual({ protocolo: '12345', obs: 'manter' });
    expect(outcome.issues).toHaveLength(0);
  });
});

const logicScreens: SchemaScreen[] = [
  {
    id: 'equipamentos',
    titleSingular: 'Equipamento',
    titleFieldKey: 'nome',
    fields: [
      field({ key: 'eletrico', label: 'Elétrico', type: 'checkbox' }),
      field({
        key: 'liberacao',
        label: 'Número liberação',
        rules: { format: { preset: 'digits' } },
        logic: { validate: 'if(eletrico == true and isEmpty(value), "Obrigatório para elétricos", null)' },
      }),
    ],
  },
];
const logicCtx = createSchemaContext(logicScreens);

describe('formatAndValidateRecord — validação por expressão', () => {
  it('dispara a mensagem da expressão sobre valores customizados', () => {
    const outcome = formatAndValidateRecord(logicCtx, 'equipamentos', {
      eletrico: true, liberacao: '',
    });
    expect(outcome.issues).toEqual([
      { path: 'liberacao', label: 'Número liberação', error: 'Obrigatório para elétricos' },
    ]);
  });

  it('não dispara quando a condição é falsa', () => {
    const outcome = formatAndValidateRecord(logicCtx, 'equipamentos', {
      eletrico: false, liberacao: '',
    });
    expect(outcome.issues).toHaveLength(0);
  });

  it('a expressão vê o valor JÁ formatado (format roda antes)', () => {
    const outcome = formatAndValidateRecord(logicCtx, 'equipamentos', {
      eletrico: true, liberacao: 'abc123',
    });
    expect(outcome.data).toEqual({ eletrico: true, liberacao: '123' });
    expect(outcome.issues).toHaveLength(0);
  });

  it('recusa quando o campo validado está AUSENTE da escrita — ausente é vazio, não aceite (#63)', () => {
    const outcome = formatAndValidateRecord(logicCtx, 'equipamentos', { eletrico: true });
    expect(outcome.issues).toEqual([
      { path: 'liberacao', label: 'Número liberação', error: 'Obrigatório para elétricos' },
    ]);
  });

  it('no update parcial, julga o registro como ele vai ficar: o gravado por baixo da escrita (#63)', () => {
    const baseline = { eletrico: false };
    expect(
      formatAndValidateRecord(logicCtx, 'equipamentos', { eletrico: true }, { baseline }).issues,
    ).toEqual([{ path: 'liberacao', label: 'Número liberação', error: 'Obrigatório para elétricos' }]);
    expect(
      formatAndValidateRecord(logicCtx, 'equipamentos', { eletrico: true }, {
        baseline: { eletrico: false, liberacao: '123' },
      }).issues,
    ).toHaveLength(0);
  });

  it('o update que não toca o campo enxerga o valor gravado dele, e não o vazio', () => {
    const outcome = formatAndValidateRecord(logicCtx, 'equipamentos', { nome: 'Serra' }, {
      baseline: { eletrico: true, liberacao: '123' },
    });
    expect(outcome.issues).toHaveLength(0);
    expect(outcome.data).toEqual({ nome: 'Serra' });
  });

  it('coexiste com a validação por regra (FieldRules) no mesmo registro', () => {
    const outcome = formatAndValidateRecord(ctx, 'persons', {
      registro: 'sp12',
    });
    expect(outcome.issues).toEqual([
      { path: 'registro', label: 'Registro OAB', error: 'Use UF + 6 dígitos' },
    ]);
  });
});

const computeScreens: SchemaScreen[] = [
  {
    id: 'itens',
    titleSingular: 'Item',
    titleFieldKey: 'descricao',
    fields: [
      field({ key: 'nome', label: 'Nome' }),
      field({ key: 'sobrenome', label: 'Sobrenome' }),
      field({ key: 'quantidade', label: 'Quantidade', type: 'number' }),
      field({ key: 'precoUnitario', label: 'Preço unitário', type: 'currency' }),
      field({
        key: 'nomeCompleto',
        label: 'Nome completo',
        logic: { compute: "trim(concat(nome, ' ', sobrenome))" },
      }),
      field({
        key: 'total',
        label: 'Total',
        type: 'currency',
        logic: { compute: 'quantidade * precoUnitario' },
      }),
      field({
        key: 'resumo',
        label: 'Resumo',
        logic: { compute: "concat(nomeCompleto, ' — R$ ', total)" },
      }),
    ],
  },
  {
    id: 'ciclicos',
    titleSingular: 'Cíclico',
    titleFieldKey: 'a',
    fields: [
      field({ key: 'a', label: 'A', logic: { compute: 'b' } }),
      field({ key: 'b', label: 'B', logic: { compute: 'a' } }),
      field({ key: 'ok', label: 'Ok', logic: { compute: "concat('valor')" } }),
      field({ key: 'quebrado', label: 'Quebrado', logic: { compute: 'funcaoInexistente(1)' } }),
    ],
  },
];
const computeCtx = createSchemaContext(computeScreens);

describe('formatAndValidateRecord — campos computados', () => {
  it('computa texto concatenado a partir de outros campos', () => {
    const outcome = formatAndValidateRecord(computeCtx, 'itens', {
      nome: 'Ana', sobrenome: 'Souza',
    });
    expect(outcome.data.nomeCompleto).toBe('Ana Souza');
    expect(outcome.issues).toHaveLength(0);
  });

  it('computa valor numérico', () => {
    const outcome = formatAndValidateRecord(computeCtx, 'itens', {
      quantidade: 3, precoUnitario: 10,
    });
    expect(outcome.data.total).toBe(30);
  });

  it('encadeia computados na ordem de dependência', () => {
    const outcome = formatAndValidateRecord(computeCtx, 'itens', {
      nome: 'Ana', sobrenome: 'Souza', quantidade: 2, precoUnitario: 5,
    });
    expect(outcome.data.resumo).toBe('Ana Souza — R$ 10');
  });

  it('usa o baseline quando o payload é parcial', () => {
    const outcome = formatAndValidateRecord(
      computeCtx,
      'itens',
      { quantidade: 4 },
      { baseline: { quantidade: 1, precoUnitario: 10 } },
    );
    expect(outcome.data.total).toBe(40);
  });

  it('sem baseline, a dependência ausente vale null — grava o mesmo que a tela, que manda o campo vazio (#101)', () => {
    const parcial = formatAndValidateRecord(computeCtx, 'itens', { quantidade: 4 });
    const pelaTela = formatAndValidateRecord(computeCtx, 'itens', { quantidade: 4, precoUnitario: null });
    expect(parcial.data.total).toBe(pelaTela.data.total);
    expect(parcial.data).toHaveProperty('total');
    expect(parcial.data).not.toHaveProperty('precoUnitario');
    expect(parcial.issues).toHaveLength(0);
  });

  it('descarta campos em ciclo sem lançar, mantendo os demais', () => {
    const outcome = formatAndValidateRecord(computeCtx, 'ciclicos', { values: {} });
    const values = outcome.data;
    expect(values.a).toBeUndefined();
    expect(values.b).toBeUndefined();
    expect(values.ok).toBe('valor');
  });

  it('ignora expressão que lança, sem bloquear a gravação', () => {
    const outcome = formatAndValidateRecord(computeCtx, 'ciclicos', { values: {} });
    expect(outcome.data.quebrado).toBeUndefined();
    expect(outcome.issues).toHaveLength(0);
  });

  it('computa em campo declarado pelo tenant numa entidade fixa', () => {
    const outcome = formatAndValidateRecord(
      createSchemaContext([
        {
          id: 'persons',
          titleSingular: 'Pessoa',
          titleFieldKey: 'name',
          fields: [
            field({ key: 'apelido', label: 'Apelido' }),
            field({ key: 'saudacao', label: 'Saudação', logic: { compute: "concat('Olá, ', apelido)" } }),
          ],
        },
      ]),
      'persons',
      { apelido: 'Ana' },
    );
    expect(outcome.data.saudacao).toBe('Olá, Ana');
  });
});

describe('computeFieldValues — preview do formulário', () => {
  it('devolve apenas os campos calculados, na ordem de dependência', () => {
    const values = computeFieldValues(computeScreens[0].fields, {
      nome: 'Ana',
      sobrenome: 'Souza',
      quantidade: 2,
      precoUnitario: 5,
    });
    expect(values).toEqual({ nomeCompleto: 'Ana Souza', total: 10, resumo: 'Ana Souza — R$ 10' });
  });

  it('devolve objeto vazio quando nenhum campo é calculado', () => {
    expect(computeFieldValues([field({ key: 'nome', label: 'Nome' })], { nome: 'Ana' })).toEqual({});
  });
});

/**
 * O caso que originou o slot: um prazo cujo veredito depende do DIA EM QUE SE OLHA. Gravado por
 * `compute`, ele guardaria a resposta do dia da gravação e mentiria a partir do dia seguinte.
 */
const deriveScreens: SchemaScreen[] = [
  {
    id: 'prazos',
    collection: 'prazos',
    titleSingular: 'Prazo',
    titleFieldKey: 'titulo',
    fields: [
      field({ key: 'titulo', label: 'Título' }),
      field({ key: 'vencimento', label: 'Vencimento', type: 'date' }),
      field({ key: 'dias', label: 'Dias de folga', type: 'number' }),
      field({
        key: 'situacao',
        label: 'Situação',
        logic: { derive: "if(vencimento < today(), 'atrasado', 'em dia')" },
      }),
      field({
        key: 'aviso',
        label: 'Aviso',
        logic: { derive: "concat(titulo, ': ', situacao)" },
      }),
      field({
        key: 'limite',
        label: 'Limite',
        logic: { compute: 'addDays(vencimento, dias)' },
      }),
    ],
  },
];

const deriveCtx = createSchemaContext(deriveScreens);

const emJulho = new Date('2026-07-15T12:00:00.000Z');
const emSetembro = new Date('2026-09-15T12:00:00.000Z');

describe('applyDerivedFields — o valor derivado na leitura', () => {
  it('responde sobre o instante recebido, e não sobre o da gravação', () => {
    const gravado = { titulo: 'Entrega', vencimento: '2026-08-01' };

    expect(applyDerivedFields(deriveCtx, 'prazos', gravado, emJulho).situacao).toBe('em dia');
    expect(applyDerivedFields(deriveCtx, 'prazos', gravado, emSetembro).situacao).toBe('atrasado');
  });

  it('não altera o registro recebido — o valor derivado só existe na cópia lida', () => {
    const gravado: Record<string, unknown> = { titulo: 'Entrega', vencimento: '2026-08-01' };
    applyDerivedFields(deriveCtx, 'prazos', gravado, emSetembro);
    expect(gravado).not.toHaveProperty('situacao');
  });

  it('encadeia derivados na ordem de dependência', () => {
    const lido = applyDerivedFields(
      deriveCtx,
      'prazos',
      { titulo: 'Entrega', vencimento: '2026-08-01' },
      emSetembro,
    );
    expect(lido.aviso).toBe('Entrega: atrasado');
  });

  it('devolve o próprio registro quando a tabela não tem campo derivado', () => {
    const gravado = { nome: 'Ana' };
    expect(applyDerivedFields(computeCtx, 'itens', gravado, emJulho)).toBe(gravado);
  });

  it('expressão que estoura deixa a chave ausente, sem impedir a leitura', () => {
    const ctxQuebrado = createSchemaContext([
      {
        id: 'prazos',
        titleSingular: 'Prazo',
        titleFieldKey: 'titulo',
        fields: [
          field({ key: 'titulo', label: 'Título' }),
          field({ key: 'quebrado', label: 'Quebrado', logic: { derive: 'inexistente.campo' } }),
        ],
      },
    ]);
    const lido = applyDerivedFields(ctxQuebrado, 'prazos', { titulo: 'Entrega' }, emJulho);
    expect(lido).not.toHaveProperty('quebrado');
    expect(lido.titulo).toBe('Entrega');
  });
});

describe('formatAndValidateRecord — campo derivado nunca é gravado', () => {
  it('descarta a folha derivada do payload, venha ela de onde vier', () => {
    const outcome = formatAndValidateRecord(deriveCtx, 'prazos', {
      titulo: 'Entrega',
      vencimento: '2026-08-01',
      situacao: 'em dia',
    });
    expect(outcome.data).not.toHaveProperty('situacao');
    expect(outcome.data.titulo).toBe('Entrega');
    expect(outcome.issues).toHaveLength(0);
  });

  it('o campo calculado continua sendo gravado, ao lado do derivado que não é', () => {
    const outcome = formatAndValidateRecord(deriveCtx, 'prazos', {
      titulo: 'Entrega',
      vencimento: '2026-08-01',
      dias: 5,
    });
    expect(String(outcome.data.limite)).toContain('2026-08-06');
    expect(outcome.data).not.toHaveProperty('situacao');
  });

  it('collectDerivedFieldKeys enumera as chaves que o portão de escrita descarta', () => {
    expect([...collectDerivedFieldKeys(deriveCtx, 'prazos')].sort()).toEqual(['aviso', 'situacao']);
    expect(collectDerivedFieldKeys(computeCtx, 'itens').size).toBe(0);
  });
});

describe('deriveFieldValues — preview do formulário', () => {
  it('devolve apenas os campos derivados, na ordem de dependência', () => {
    expect(
      deriveFieldValues(deriveScreens[0].fields, { titulo: 'Entrega', vencimento: '2026-08-01' }, emSetembro),
    ).toEqual({ situacao: 'atrasado', aviso: 'Entrega: atrasado' });
  });

  it('devolve objeto vazio quando nenhum campo é derivado', () => {
    expect(deriveFieldValues([field({ key: 'nome', label: 'Nome' })], { nome: 'Ana' })).toEqual({});
  });
});

describe('formatAndValidateRecord — tipo declarado', () => {
  it('grava a data do formulário como Date, no dia escolhido', () => {
    const outcome = formatAndValidateRecord(ctx, 'audiencias', { data: '2026-07-15' });
    const value = outcome.data.data as Date;

    expect(value).toBeInstanceOf(Date);
    expect([value.getFullYear(), value.getMonth() + 1, value.getDate()]).toEqual([2026, 7, 15]);
  });

  it('data vazia é ausência de data, não texto vazio', () => {
    expect(formatAndValidateRecord(ctx, 'audiencias', { data: '' }).data.data).toBeNull();
    expect(formatAndValidateRecord(ctx, 'audiencias', { data: null }).data.data).toBeNull();
  });

  it('preserva a Date que já chega pronta do motor de workflows', () => {
    const date = new Date(2026, 6, 15);
    expect(formatAndValidateRecord(ctx, 'audiencias', { data: date }).data.data).toBe(date);
  });

  it('número e booleano também seguem o tipo declarado', () => {
    const outcome = formatAndValidateRecord(ctx, 'audiencias', { sala: '12', virtual: 'true' });
    expect(outcome.data).toEqual({ sala: 12, virtual: true });
  });
});

describe('formatAndValidateRecord — transparência', () => {
  it('não altera nada em tabela sem regras', () => {
    const data = { key: 'x', label: 'X' };
    const outcome = formatAndValidateRecord(ctx, 'personTypes', data);
    expect(outcome.data).toEqual(data);
    expect(outcome.issues).toHaveLength(0);
  });
});

const businessDayScreens: SchemaScreen[] = [
  {
    id: 'deadlines',
    titleSingular: 'Deadline',
    titleFieldKey: 'title',
    fields: [
      field({ key: 'title', label: 'Title' }),
      field({ key: 'start', label: 'Start', type: 'date' }),
      field({ key: 'calendars', label: 'Calendars' }),
      field({ key: 'due', label: 'Due', logic: { compute: 'addBusinessDays(start, 1, calendars)' } }),
      field({ key: 'note', label: 'Note', logic: { validate: 'isBusinessDay(start, calendars) ? "" : "start on a business day"' } }),
    ],
  },
];
const businessDayCtx = createSchemaContext(businessDayScreens);

const national = createBusinessCalendarSet([
  businessCalendarOf('cal-1', { key: 'national', weekend: [0, 6], years: { '2026': ['2026-04-03'] } }),
]);

describe('formatAndValidateRecord — contas de dias úteis', () => {
  it('computa o prazo pelos calendários do gate', () => {
    const outcome = withAmbientBusinessCalendars(national, () =>
      formatAndValidateRecord(businessDayCtx, 'deadlines', { start: '2026-04-02', calendars: 'national' }),
    );
    expect(outcome.data.due).toBe('2026-04-06');
    expect(outcome.issues).toEqual([]);
  });

  it('a recusa NÃO é engolida: vira pendência que bloqueia o save, nomeando o calendário', () => {
    const outcome = withAmbientBusinessCalendars(national, () =>
      formatAndValidateRecord(businessDayCtx, 'deadlines', { start: '2026-04-02', calendars: 'state' }),
    );
    expect(outcome.data.due).toBeUndefined();
    expect(outcome.issues).toEqual([
      {
        path: 'due',
        label: 'Due',
        error: '@core.records/business-days.error.not-found',
        errorParams: { calendar: 'state' },
      },
      {
        path: 'note',
        label: 'Note',
        error: '@core.records/business-days.error.not-found',
        errorParams: { calendar: 'state' },
      },
    ]);
  });

  it('sem extensão de calendários, a recusa é "indisponível" — nunca o prazo sem os feriados', () => {
    const outcome = formatAndValidateRecord(businessDayCtx, 'deadlines', { start: '2026-04-02', calendars: 'national' });
    expect(outcome.issues.map((issue) => issue.error)).toEqual([
      '@core.records/business-days.error.unavailable',
      '@core.records/business-days.error.unavailable',
    ]);
  });

  it('a tabela diz se cita uma conta — é o que decide se o servidor lê os calendários', () => {
    expect(tableMentionsBusinessDays(businessDayCtx, 'deadlines')).toBe(true);
    expect(tableMentionsBusinessDays(computeCtx, 'itens')).toBe(false);
  });
});

describe('campo declarado AUSENTE da gravação vale null em toda expressão (#101)', () => {
  const ctxLiquido = createSchemaContext([
    {
      id: 'items',
      titleSingular: 'Item',
      titleFieldKey: 'title',
      fields: [
        field({ key: 'title', label: 'Title' }),
        field({ key: 'amount', label: 'Amount', type: 'currency' }),
        field({ key: 'discount', label: 'Discount', type: 'currency' }),
        field({ key: 'net', label: 'Net', type: 'currency', logic: { compute: 'amount - coalesce(discount, 0)' } }),
        field({ key: 'band', label: 'Band', logic: { derive: "if(isEmpty(discount), 'full price', 'discounted')" } }),
      ],
    },
  ]);

  it('o compute grava quando a escrita deixa de fora um campo que ele lê', () => {
    const semDesconto = formatAndValidateRecord(ctxLiquido, 'items', { title: 'x', amount: 100 });
    const comNulo = formatAndValidateRecord(ctxLiquido, 'items', { title: 'y', amount: 100, discount: null });
    expect(semDesconto.data.net).toBe(100);
    expect(comNulo.data.net).toBe(100);
  });

  it('no update parcial, o compute lê o gravado e trata como null o que nunca foi gravado', () => {
    const outcome = formatAndValidateRecord(ctxLiquido, 'items', { amount: 80 }, { baseline: { title: 'x', amount: 100 } });
    expect(outcome.data.net).toBe(80);
  });

  it('o derive responde na leitura do registro que nunca gravou o campo', () => {
    expect(applyDerivedFields(ctxLiquido, 'items', { title: 'x', amount: 100 }, emJulho).band).toBe('full price');
  });

  it('a prévia do formulário calcula igual quando o valor do campo não chegou', () => {
    const fields = ctxLiquido.screens.get('items')?.fields ?? [];
    expect(computeFieldValues(fields, { title: 'x', amount: 100 })).toEqual({ net: 100 });
    expect(deriveFieldValues(fields, { title: 'x', amount: 100 }, emJulho)).toEqual({ band: 'full price' });
  });

  it('campo que a tela NÃO declara continua indefinido — a expressão quebrada não vira null', () => {
    const quebrado = createSchemaContext([
      {
        id: 'items',
        titleSingular: 'Item',
        titleFieldKey: 'title',
        fields: [
          field({ key: 'title', label: 'Title' }),
          field({ key: 'eco', label: 'Eco', logic: { compute: 'concat(title, inexistente)' } }),
        ],
      },
    ]);
    expect(formatAndValidateRecord(quebrado, 'items', { title: 'x' }).data).not.toHaveProperty('eco');
  });
});

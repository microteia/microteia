import { describe, expect, it } from 'vitest';
import { createSchemaContext } from '../pathResolver';
import type { SchemaScreen } from '../pathResolver';
import { promptRecordCollection, withContainerAnswers } from './reportPromptContainer';
import { validateReportSpec } from './validateReportSpec';
import { deriveReportRequires, REPORT_CAPABILITIES } from './reportCapabilities';
import type { ReportPrompt, ReportSpec } from './reportSpec';

const contas: SchemaScreen = {
  id: 'contas',
  titleSingular: 'Conta',
  titleFieldKey: 'nome',
  fields: [
    { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'design' },
    { key: 'gestor', label: 'Gestor', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'design' },
  ],
  memberVisibility: { userFields: ['gestor'], container: true },
};
const lancamentos: SchemaScreen = {
  id: 'lancamentos',
  titleSingular: 'Lançamento',
  titleFieldKey: 'mes',
  fields: [
    { key: 'conta', label: 'Conta', type: 'reference', refEntity: 'contas', required: false, order: 0, origin: 'design' },
    { key: 'mes', label: 'Mês', type: 'text', required: false, order: 1, origin: 'design' },
    { key: 'valor', label: 'Valor', type: 'currency', required: false, order: 2, origin: 'design' },
  ],
  memberVisibility: { userFields: [], inheritFrom: { field: 'conta' }, rootField: 'conta', rootCollection: 'contas' },
};
const schema = createSchemaContext([contas, lancamentos], []);

const report = (table: string, prompts: ReportPrompt[]): ReportSpec => ({
  v: 1,
  dataset: { table, dimensions: [{ key: 'mes', path: table === 'contas' ? 'nome' : 'mes' }], measures: [{ key: 'qtd', op: 'count' }] },
  shape: { kind: 'summary', groupBy: [{ dimension: 'mes' }], values: ['qtd'] },
  presentation: { prompts },
});

describe('promptRecordCollection — a coleção cujo registro responde o filtro (#120)', () => {
  it('a referência leva à coleção apontada', () => {
    expect(promptRecordCollection(schema, 'lancamentos', 'conta')).toBe('contas');
  });

  it('o `id` é o registro da própria tabela, ou o da referência antes dele', () => {
    expect(promptRecordCollection(schema, 'contas', 'id')).toBe('contas');
    expect(promptRecordCollection(schema, 'lancamentos', 'conta.id')).toBe('contas');
  });

  it('o que não é registro — um campo, um caminho inválido, uma tabela desconhecida — é null', () => {
    expect(promptRecordCollection(schema, 'lancamentos', 'mes')).toBeNull();
    expect(promptRecordCollection(schema, 'lancamentos', 'naoExiste')).toBeNull();
    expect(promptRecordCollection(schema, 'naoExiste', 'conta')).toBeNull();
  });
});

describe('withContainerAnswers — o container responde o filtro ligado a ele', () => {
  const spec = report('lancamentos', [
    { key: 'conta', path: 'conta', op: 'in', required: true, fromContainer: true },
    { key: 'mes', path: 'mes', op: 'eq' },
  ]);

  it('preenche só o filtro ligado, e só quando a chave não veio', () => {
    expect(withContainerAnswers(spec, {}, 'c1', schema)).toEqual({ conta: 'c1' });
    expect(withContainerAnswers(spec, { conta: ['c2'] }, 'c1', schema)).toEqual({ conta: ['c2'] });
  });

  it('a resposta vazia é "sem restrição", e o container não passa por cima dela', () => {
    expect(withContainerAnswers(spec, { conta: null }, 'c1', schema)).toEqual({ conta: null });
  });

  it('o filtro que NÃO aponta a tela de container não recebe o id dele — abre vazio, como o aviso diz', () => {
    const malApontado = report('lancamentos', [{ key: 'mes', path: 'mes', op: 'eq', fromContainer: true }]);
    expect(withContainerAnswers(malApontado, {}, 'c1', schema)).toEqual({});
  });

  it('no escritório sem tela de container, nada é preenchido', () => {
    const semContainer = createSchemaContext([{ ...contas, memberVisibility: { userFields: ['gestor'] } }, lancamentos], []);
    expect(withContainerAnswers(spec, {}, 'c1', semContainer)).toEqual({});
  });

  it('sem container — "todos os meus" — as respostas ficam como vieram', () => {
    const values = { mes: '2026-07' };
    expect(withContainerAnswers(spec, values, null, schema)).toBe(values);
    expect(withContainerAnswers(spec, values, '  ', schema)).toBe(values);
  });
});

describe('validateReportSpec — fromContainer', () => {
  const warningOf = (spec: ReportSpec, ctx = schema) => validateReportSpec(spec, { schema: ctx })
    .filter((issue) => issue.error === '@core.reports/prompt.container.not-reference');

  it('o filtro que aponta a tela de container passa calado', () => {
    expect(warningOf(report('lancamentos', [{ key: 'conta', path: 'conta', op: 'in', fromContainer: true }]))).toEqual([]);
    expect(warningOf(report('contas', [{ key: 'conta', path: 'id', op: 'in', fromContainer: true }]))).toEqual([]);
  });

  it('o que aponta outra coisa AVISA — o relatório continua certo, só não vem preenchido', () => {
    const issues = warningOf(report('lancamentos', [{ key: 'mes', path: 'mes', op: 'eq', fromContainer: true }]));
    expect(issues).toEqual([{
      field: 'presentation.prompts[0].fromContainer',
      error: '@core.reports/prompt.container.not-reference',
      errorParams: { key: 'mes' },
      severity: 'warning',
    }]);
  });

  it('no escritório sem tela de container, a declaração fica inerte', () => {
    const semContainer = createSchemaContext([{ ...contas, memberVisibility: { userFields: ['gestor'] } }, lancamentos], []);
    expect(warningOf(report('lancamentos', [{ key: 'mes', path: 'mes', op: 'eq', fromContainer: true }]), semContainer)).toEqual([]);
  });
});

describe('capacidade presentation.prompt.container', () => {
  it('é derivada do filtro que a usa, e este kernel a conhece', () => {
    const spec = report('lancamentos', [{ key: 'conta', path: 'conta', op: 'in', fromContainer: true }]);
    expect(deriveReportRequires(spec)).toContain('presentation.prompt.container');
    expect(deriveReportRequires(report('lancamentos', [{ key: 'conta', path: 'conta', op: 'in' }])))
      .not.toContain('presentation.prompt.container');
    expect(REPORT_CAPABILITIES).toContain('presentation.prompt.container');
  });
});

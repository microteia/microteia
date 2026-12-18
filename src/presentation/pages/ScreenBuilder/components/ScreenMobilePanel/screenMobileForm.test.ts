import { describe, expect, it } from 'vitest';
import {
  defaultMobileCardSource,
  defaultMobileDetailSource,
  fromMobileForm,
  mobileCardFormIssues,
  mobileDetailFormIssues,
  moveMobileAction,
  toMobileForm,
  toggleMobileAction,
} from './screenMobileForm';

describe('as ações na aba "Celular"', () => {
  it('a lista volta como foi, inclusive vazia', () => {
    expect(fromMobileForm(toMobileForm({ enabled: true, actions: ['b', 'a'] }))).toEqual({ enabled: true, actions: ['b', 'a'] });
    expect(fromMobileForm(toMobileForm({ enabled: true, actions: [] }))).toEqual({ enabled: true, actions: [] });
  });

  it('quem nunca escolheu não declara nada; quem tira a lista de uma tela que a tinha grava "todas"', () => {
    const all = toMobileForm({ enabled: true });
    expect(all.actions).toBeNull();
    expect(fromMobileForm(all, { enabled: true })).toEqual({ enabled: true });
    expect(fromMobileForm(all, { enabled: true, actions: ['a'] })).toEqual({ enabled: true, actions: null });
    expect(fromMobileForm(all, { enabled: true, actions: null })).toEqual({ enabled: true, actions: null });
  });

  it('marcar põe no fim, desmarcar tira, e as setas param nas pontas', () => {
    expect(toggleMobileAction(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleMobileAction(['a', 'b'], 'a')).toEqual(['b']);
    expect(moveMobileAction(['a', 'b', 'c'], 'c', -1)).toEqual(['a', 'c', 'b']);
    expect(moveMobileAction(['a', 'b'], 'a', -1)).toEqual(['a', 'b']);
    expect(moveMobileAction(['a', 'b'], 'b', 1)).toEqual(['a', 'b']);
  });
});

describe('criar no celular na aba "Celular"', () => {
  it('salvar o painel mantém o `create` gravado, que ele ainda não edita', () => {
    const declared = { enabled: true, create: { fields: ['title'] } };
    expect(fromMobileForm({ ...toMobileForm(declared), order: '3' }, declared)).toEqual({ enabled: true, order: 3, create: { fields: ['title'] } });
    expect(fromMobileForm(toMobileForm({ enabled: true, create: false }), { enabled: true, create: false })).toEqual({ enabled: true, create: false });
  });
});

describe('os desenhos na aba "Celular"', () => {
  const fields = [
    { key: 'name', type: 'text', section: null, hidden: false },
    { key: 'code', type: 'text', section: null, hidden: true },
  ];
  const drawn = {
    enabled: true,
    card: { body: [{ type: 'title' as const }] },
    detail: { body: [{ type: 'field' as const, field: 'name', label: true }] },
  };

  it('o desenho gravado volta como foi, e desmarcar o retira', () => {
    const form = toMobileForm(drawn);
    expect(fromMobileForm(form, drawn)).toEqual(drawn);
    expect(fromMobileForm({ ...form, cardCustom: false, detailCustom: false }, drawn)).toEqual({ enabled: true });
  });

  it('os pontos de partida não têm problema, e o do registro não põe o campo que o formulário esconde', () => {
    const form = {
      ...toMobileForm(null),
      cardCustom: true,
      cardSource: defaultMobileCardSource(),
      detailCustom: true,
      detailSource: defaultMobileDetailSource(fields),
    };
    expect(mobileCardFormIssues(form, fields)).toEqual([]);
    expect(mobileDetailFormIssues(form, fields)).toEqual([]);
    expect(form.detailSource).toContain('"name"');
    expect(form.detailSource).not.toContain('"code"');
  });

  it('o JSON que não parseia, o que não é objeto e o campo inexistente são problemas; desmarcado, nenhum', () => {
    const problem = (detailSource: string, detailCustom = true) =>
      mobileDetailFormIssues({ ...toMobileForm(null), detailCustom, detailSource }, fields).map((one) => one.message.split('/')[1]);
    expect(problem('{')).toEqual(['portal-template.issue.json']);
    expect(problem('[]')).toEqual(['mobile.issue.template']);
    expect(problem('{ "body": [{ "type": "field", "field": "ghost" }] }')).toEqual(['card-template.issue.field-unknown']);
    expect(problem('{', false)).toEqual([]);
  });
});

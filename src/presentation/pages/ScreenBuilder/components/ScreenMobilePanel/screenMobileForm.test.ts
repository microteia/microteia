import { describe, expect, it } from 'vitest';
import {
  defaultMobileCardSource,
  defaultMobileDetailSource,
  fromMobileForm,
  mobileCardFormIssues,
  mobileCreateFormIssues,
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
  const fields = [
    { key: 'title', required: true },
    { key: 'code', required: true, autoValue: { kind: 'sequence', pattern: '{seq}' } },
    { key: 'notes' },
  ];
  const keys = fields.map((field) => field.key);

  it('a escolha gravada volta como foi: todos os campos, a lista na ordem, ou desligado', () => {
    const roundTrip = (create: unknown) => {
      const declared = { enabled: true, create } as Parameters<typeof toMobileForm>[0];
      return fromMobileForm(toMobileForm(declared), declared, keys);
    };
    expect(roundTrip(true)).toEqual({ enabled: true, create: true });
    expect(roundTrip({ fields: ['notes', 'title'] })).toEqual({ enabled: true, create: { fields: ['notes', 'title'] } });
    expect(roundTrip(false)).toEqual({ enabled: true, create: false });
  });

  it('desligar grava `false` só onde havia declaração: quem nunca ligou não declara nada', () => {
    const off = { ...toMobileForm({ enabled: true, create: true }), create: false };
    expect(fromMobileForm(off, { enabled: true, create: true })).toEqual({ enabled: true, create: false });
    expect(fromMobileForm(toMobileForm({ enabled: true }), { enabled: true })).toEqual({ enabled: true });
    expect(fromMobileForm({ ...toMobileForm(null), create: true })).toEqual({ enabled: false, create: true });
  });

  it('o campo que saiu da tela não é gravado; tela sem campos próprios grava a lista como está', () => {
    const form = { ...toMobileForm(null), create: true, createFields: ['ghost', 'title'] };
    expect(fromMobileForm(form, null, keys).create).toEqual({ fields: ['title'] });
    expect(fromMobileForm(form, null, []).create).toEqual({ fields: ['ghost', 'title'] });
  });

  it('a lista vazia e o obrigatório que ninguém preenche impedem gravar; o código gerado, não', () => {
    const problems = (createFields: string[] | null, create = true) =>
      mobileCreateFormIssues({ ...toMobileForm(null), create, createFields }, fields)
        .map((one) => `${one.message.split('/')[1]} ${one.messageParams.field ?? ''}`.trim());
    expect(problems(['title'])).toEqual([]);
    expect(problems(null)).toEqual([]);
    expect(problems(['notes'])).toEqual(['mobile.panel.create.required title']);
    expect(problems([])).toEqual(['mobile.panel.create.empty']);
    expect(problems(['ghost'])).toEqual(['mobile.panel.create.empty']);
    expect(problems([], false)).toEqual([]);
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

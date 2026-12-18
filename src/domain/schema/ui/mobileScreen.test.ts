import { describe, expect, it } from 'vitest';
import { mergeMobileScreen, mobileScreenIssues, readMobileCreate, readMobileScreen } from './mobileScreen';

describe('mobileScreenIssues', () => {
  it('aceita a ausência e a declaração bem formada', () => {
    expect(mobileScreenIssues(undefined)).toEqual([]);
    expect(mobileScreenIssues({ enabled: true })).toEqual([]);
    expect(mobileScreenIssues({ enabled: false, order: 3 })).toEqual([]);
  });

  it('recusa o que não é objeto, o `enabled` que não é booleano e a posição que não é número', () => {
    expect(mobileScreenIssues(true, 'screens[0].mobile')).toEqual([
      { message: '@core.records/mobile.issue.not-object', messageParams: { where: 'screens[0].mobile' } },
    ]);
    expect(mobileScreenIssues({ enabled: 'yes', order: 'first' }).map((one) => one.messageParams.where))
      .toEqual(['mobile.enabled', 'mobile.order']);
  });

  it('as ações são chaves sem repetição; `null` e vazia são respostas', () => {
    const wrong = (actions: unknown) => mobileScreenIssues({ enabled: true, actions }).map((one) => one.messageParams.where);
    expect(wrong(['a', 'b'])).toEqual([]);
    expect(wrong([])).toEqual([]);
    expect(wrong(null)).toEqual([]);
    expect(wrong('a')).toEqual(['mobile.actions']);
    expect(wrong(['a', 'a'])).toEqual(['mobile.actions']);
    expect(wrong(['a', ''])).toEqual(['mobile.actions']);
  });

  it('criar é booleano ou uma lista de campos não vazia, sem repetição', () => {
    const wrong = (create: unknown) => mobileScreenIssues({ enabled: true, create }).map((one) => one.messageParams.where);
    expect(wrong(true)).toEqual([]);
    expect(wrong(false)).toEqual([]);
    expect(wrong(null)).toEqual([]);
    expect(wrong({ fields: ['title'] })).toEqual([]);
    expect(wrong('yes')).toEqual(['mobile.create']);
    expect(wrong({ fields: [] })).toEqual(['mobile.create']);
    expect(wrong({ fields: ['a', 'a'] })).toEqual(['mobile.create']);
    expect(wrong({})).toEqual(['mobile.create']);
  });
});

describe('readMobileScreen', () => {
  it('só `enabled: true` escrito põe a tela no menu', () => {
    expect(readMobileScreen(null)).toBeNull();
    expect(readMobileScreen({})).toEqual({ enabled: false });
    expect(readMobileScreen({ enabled: 'true', order: Number.NaN })).toEqual({ enabled: false });
    expect(readMobileScreen({ enabled: true, order: 2 })).toEqual({ enabled: true, order: 2 });
    expect(readMobileScreen({ enabled: true, actions: ['a', 3] })).toEqual({ enabled: true, actions: ['a'] });
    expect(readMobileScreen({ enabled: true, actions: null })).toEqual({ enabled: true, actions: null });
  });

  it('criar é lido como foi declarado, e a lista malformada some', () => {
    expect(readMobileScreen({ enabled: true, create: true })).toEqual({ enabled: true, create: true });
    expect(readMobileScreen({ enabled: true, create: { fields: ['a', 3, 'a'] } })).toEqual({ enabled: true, create: { fields: ['a'] } });
    expect(readMobileScreen({ enabled: true, create: { fields: [] } })).toEqual({ enabled: true });
    expect(readMobileScreen({ enabled: true, create: 'yes' })).toEqual({ enabled: true });
  });
});

describe('readMobileCreate', () => {
  it('ausente ou falso, o celular só lê; verdadeiro, o formulário inteiro; lista, só aqueles campos', () => {
    expect(readMobileCreate(null)).toBeNull();
    expect(readMobileCreate({ enabled: true })).toBeNull();
    expect(readMobileCreate({ enabled: true, create: false })).toBeNull();
    expect(readMobileCreate({ enabled: true, create: true })).toEqual({ fields: null });
    expect(readMobileCreate({ enabled: true, create: { fields: ['b', 'a'] } })).toEqual({ fields: ['b', 'a'] });
  });
});

describe('mergeMobileScreen', () => {
  it('a tela que o escritório tirou do celular continua fora, e a posição nova do pacote entra', () => {
    expect(mergeMobileScreen({ enabled: true, order: 5 }, { enabled: false, order: 1 })).toEqual({ enabled: false, order: 5 });
  });

  it('a que o escritório ligou sobrevive à versão que não declara nada', () => {
    expect(mergeMobileScreen(null, { enabled: true, order: 1 })).toEqual({ enabled: true, order: 1 });
  });

  it('sem nada gravado, vale a do pacote; sem nenhuma das duas, nada', () => {
    expect(mergeMobileScreen({ enabled: true }, null)).toEqual({ enabled: true });
    expect(mergeMobileScreen(null, undefined)).toBeNull();
  });

  it('as ações que o escritório escolheu ficam: a que ele tirou não volta, e a nova da versão entra', () => {
    const declared = { enabled: true, actions: ['a', 'b', 'nova'] };
    expect(mergeMobileScreen(declared, { enabled: true, actions: ['b'] }, new Set(['nova'])))
      .toEqual({ enabled: true, actions: ['b', 'nova'] });
    expect(mergeMobileScreen(declared, { enabled: true, actions: null }, new Set(['nova'])))
      .toEqual({ enabled: true, actions: null });
  });

  it('sem escolha gravada, vale a lista do pacote; e o pacote que a retira não apaga a gravada', () => {
    expect(mergeMobileScreen({ enabled: true, actions: ['a'] }, { enabled: false })).toEqual({ enabled: false, actions: ['a'] });
    expect(mergeMobileScreen({ enabled: true }, { enabled: true, actions: ['a'] })).toEqual({ enabled: true, actions: ['a'] });
  });

  it('criar: a escolha do escritório fica, e só o campo novo da versão que a lista pede entra', () => {
    const declared = { enabled: true, create: { fields: ['a', 'b', 'novo', 'antigo'] } };
    expect(mergeMobileScreen(declared, { enabled: true, create: { fields: ['b'] } }, undefined, new Set(['novo'])))
      .toEqual({ enabled: true, create: { fields: ['b', 'novo'] } });
    expect(mergeMobileScreen(declared, { enabled: true, create: false }, undefined, new Set(['novo'])))
      .toEqual({ enabled: true, create: false });
    expect(mergeMobileScreen(declared, { enabled: true, create: true }, undefined, new Set(['novo'])))
      .toEqual({ enabled: true, create: true });
  });

  it('criar: sem escolha gravada vale a do pacote, e o pacote que a retira não apaga a gravada', () => {
    expect(mergeMobileScreen({ enabled: true, create: true }, { enabled: true })).toEqual({ enabled: true, create: true });
    expect(mergeMobileScreen({ enabled: true }, { enabled: true, create: { fields: ['a'] } }))
      .toEqual({ enabled: true, create: { fields: ['a'] } });
  });
});

import { describe, expect, it } from 'vitest';
import { mergeMobileScreen, mobileScreenIssues, readMobileScreen } from './mobileScreen';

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
});

describe('readMobileScreen', () => {
  it('só `enabled: true` escrito põe a tela no menu', () => {
    expect(readMobileScreen(null)).toBeNull();
    expect(readMobileScreen({})).toEqual({ enabled: false });
    expect(readMobileScreen({ enabled: 'true', order: Number.NaN })).toEqual({ enabled: false });
    expect(readMobileScreen({ enabled: true, order: 2 })).toEqual({ enabled: true, order: 2 });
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
});

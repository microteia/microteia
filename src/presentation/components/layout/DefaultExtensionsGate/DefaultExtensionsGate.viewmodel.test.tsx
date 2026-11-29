// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { DefaultExtensionsOnboarding } from '../../../../domain/schema/plugin/defaultExtensions';
import type { IExtensionOnboardingRepository } from '../../../../domain/repositories/IExtensionOnboardingRepository';

// ─── A lista do servidor, que é quem instala (#59, fase 3) ───────────────────────────────────────────
let onboardingState: DefaultExtensionsOnboarding | null = null;
const onboardingListeners = new Set<(state: DefaultExtensionsOnboarding | null) => void>();
const publish = (state: DefaultExtensionsOnboarding | null) => {
  onboardingState = state;
  act(() => onboardingListeners.forEach((listener) => listener(onboardingState)));
};
const resumeCalls: string[] = [];
const onboardingRepo: IExtensionOnboardingRepository = {
  subscribe: (_tenantId, onChange) => {
    onboardingListeners.add(onChange);
    onChange(onboardingState);
    return () => onboardingListeners.delete(onChange);
  },
  resume: async (tenantId) => { resumeCalls.push(tenantId); },
};

let canManage = true;
let ownerId = 'outra-pessoa';
const pkg = (id: string) => ({ manifest: { id, version: '1.0.0', kernel: '*', name: `Nome ${id}` }, summary: '', workflows: [] });

vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1', ownerId } }) }));
vi.mock('../../../../stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'dona' } }) }));
vi.mock('../../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => canManage }) }));
vi.mock('../../../../stores/usePublicExtensions', () => ({
  usePublicExtensions: () => ({
    publicExtensions: [{ domain: 'com.acme.crm', status: 'approved', package: pkg('com.acme.crm') }],
    isLoading: false,
  }),
}));
vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => ({ extensionOnboardingRepository: onboardingRepo }) }));
vi.mock('../../../shared/i18n/useProspectiveCatalog', () => ({ useProspectiveCatalog: () => ({ locale: 'en', messages: {} }) }));
vi.mock('../../../../domain/schema/i18n/messageRef', () => ({ resolveLabel: (_catalog: unknown, value: string) => value }));
vi.mock('../../../../plugins/marketplace/catalog', () => ({
  MARKETPLACE_CATALOG: [{ manifest: { id: 'com.microteia.brasil', version: '2.0.0', kernel: '*', name: 'Brasil' }, summary: '', workflows: [] }],
}));

const { useDefaultExtensionsGateViewModel } = await import('./DefaultExtensionsGate.viewmodel');

beforeEach(() => {
  onboardingState = null;
  onboardingListeners.clear();
  resumeCalls.length = 0;
  canManage = true;
  ownerId = 'outra-pessoa';
});

describe('DefaultExtensionsGate — a primeira entrada de um escritório novo', () => {
  it('sem lista, o portão não aparece e não pede nada ao servidor', () => {
    const { result } = renderHook(() => useDefaultExtensionsGateViewModel());
    expect(result.current.active).toBe(false);
    expect(resumeCalls).toEqual([]);
  });

  it('acompanha a instalação do servidor e some quando a lista esvazia', () => {
    onboardingState = { pending: ['com.microteia.brasil', 'com.acme.crm'], failed: [] };
    const { result } = renderHook(() => useDefaultExtensionsGateViewModel());
    expect(result.current.active).toBe(true);
    expect(result.current).toMatchObject({ done: 0, total: 2, currentName: 'Brasil' });

    publish({ pending: ['com.acme.crm'], failed: [], installing: { id: 'com.acme.crm', at: 1 } });
    expect(result.current).toMatchObject({ done: 1, total: 2, currentName: 'Nome com.acme.crm' });

    publish({ pending: [], failed: [] });
    expect(result.current.active).toBe(false);
  });

  it('ao abrir, pede ao servidor que retome — é o que destrava uma corrente que caiu no meio', () => {
    onboardingState = { pending: ['com.acme.crm'], failed: [] };
    renderHook(() => useDefaultExtensionsGateViewModel());
    expect(resumeCalls).toEqual(['t1']);
  });

  it('no fim, mostra o que não entrou e o motivo, e espera "continuar"', () => {
    onboardingState = { pending: ['com.acme.crm', 'com.acme.gone'], failed: [] };
    const { result } = renderHook(() => useDefaultExtensionsGateViewModel());

    publish({
      pending: [],
      failed: ['com.acme.gone'],
      failures: { 'com.acme.gone': { message: '@core.marketplace/onboarding.unavailable' } },
    });
    expect(result.current).toMatchObject({ active: true, finished: true });
    expect(result.current.failures).toEqual([
      { id: 'com.acme.gone', name: 'com.acme.gone', params: { detail: '@core.marketplace/onboarding.unavailable' } },
    ]);

    act(() => result.current.dismiss());
    expect(result.current.active).toBe(false);
  });

  it('a falha de uma passada que ninguém acompanhou não prende quem entra depois', () => {
    onboardingState = { pending: [], failed: ['com.acme.gone'] };
    const { result } = renderHook(() => useDefaultExtensionsGateViewModel());
    expect(result.current.active).toBe(false);
  });

  it('o membro sem extensions.manage não vê o portão nem pede a retomada', () => {
    canManage = false;
    onboardingState = { pending: ['com.acme.crm'], failed: [] };
    const { result } = renderHook(() => useDefaultExtensionsGateViewModel());
    expect(result.current.active).toBe(false);
    expect(resumeCalls).toEqual([]);
  });

  it('o dono vê o portão mesmo quando o plano lhe nega extensions.manage', () => {
    canManage = false;
    ownerId = 'dona';
    onboardingState = { pending: ['com.acme.crm'], failed: [] };
    const { result } = renderHook(() => useDefaultExtensionsGateViewModel());
    expect(result.current.active).toBe(true);
  });
});

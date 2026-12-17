// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UI_NAV_POINT, UI_PAGE_POINT } from '../../../../../domain/schema/ui/uiExtensionPoints';
import { coreReportsPlugin } from '../../../../../plugins/core.reports/manifest';
import { useMobileMenuViewModel } from './MobileMenu.viewmodel';

const contributed = (point: string) => (coreReportsPlugin.manifest.contributes ?? [])
  .filter((contribution) => contribution.point === point)
  .map((contribution) => ({ ...contribution, pluginId: 'core.reports' }));
const NAV = contributed(UI_NAV_POINT);
const PAGES = contributed(UI_PAGE_POINT);
const BAR = new Set<string>();
const state = vi.hoisted(() => ({ openable: [] as unknown[] }));

vi.mock('../../../../../stores/useAuth', () => ({ useAuth: () => ({ userRole: 'USER' }) }));
vi.mock('../../../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => true, canAny: () => true }) }));
vi.mock('../../../../../stores/useScreenDefinitions', () => ({ useScreenDefinitions: () => ({ dynamicScreens: [] }) }));
vi.mock('../../../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1', name: 'Casa' } }) }));
vi.mock('../../../../shared/useUiContributions', () => ({ useNavContributions: () => NAV, usePageContributions: () => PAGES }));
vi.mock('../../../../shared/useNavTarget', () => ({
  useNavEntryResolver: () => (item: { key: string; label: string; icon: string }) => ({ ...item, tabKey: item.key, entry: item }),
  useOpenNavEntry: () => vi.fn(),
}));
vi.mock('../../../../shared/useNavBadgeCount', () => ({ useNavBadgeCount: () => () => 0 }));
vi.mock('../../../../shared/brand/useBrand', () => ({ useBrand: () => ({ name: 'M', logo: '' }) }));
vi.mock('../../../../shared/i18n/useT', () => ({ useLabel: () => (value: string) => value }));
vi.mock('../../../../shared/report/useOpenableReports', () => ({ useOpenableReports: () => state.openable }));

const keys = () => renderHook(() => useMobileMenuViewModel({ barPageKeys: BAR, active: true, hasHomeWidgets: false }))
  .result.current.items.map((item) => item.key);

describe('relatórios no menu do celular (#163)', () => {
  beforeEach(() => { state.openable = []; });

  it('entram para quem consegue abrir ao menos um', () => {
    state.openable = [{ id: 'r1' }];
    expect(keys()).toEqual([expect.stringMatching(/:reports$/)]);
  });

  it('sem nenhum que se abra, não há porta para uma lista vazia', () => {
    expect(keys()).toEqual([]);
  });
});

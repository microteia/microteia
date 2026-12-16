import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../../stores/useAuth';
import { useNotification } from '../../../../../stores/useNotification';
import { useTenant } from '../../../../../stores/useTenant';
import { useWorkspace } from '../../../../../stores/useWorkspace';
import { useWorkingContainer } from '../../../../../stores/useWorkingContainer';
import { useScreenDefinitions } from '../../../../../stores/useScreenDefinitions';
import { saveShellPreference } from '../../../../../infrastructure/device/shellPreference';
import { MOBILE_PATH } from '../../../../../shared/constants/mobilePaths';
import { useLabel, useT } from '../../../../shared/i18n/useT';

const PROFILE_PAGE_KEY = 'profile';

export interface MobileMoreViewModel {
  name: string;
  email: string;
  photoURL: string | null;
  openProfile: () => void;
  /** Os escritórios da pessoa; vazio quando ela só tem um, e não há o que trocar. */
  tenants: { id: string; name: string; current: boolean }[];
  switching: boolean;
  selectTenant: (tenantId: string) => void;
  /** O título da tela de container, ou `null` no escritório que não declarou uma. */
  containerLabel: string | null;
  openFullVersion: () => void;
  signOut: () => void;
}

export const useMobileMoreViewModel = (): MobileMoreViewModel => {
  const { user, effectiveName, effectivePhotoURL, signOut } = useAuth();
  const { currentTenant, availableTenants, selectTenant } = useTenant();
  const { openTab } = useWorkspace();
  const { collection } = useWorkingContainer();
  const { getDefinition } = useScreenDefinitions();
  const { notify } = useNotification();
  const navigate = useNavigate();
  const label = useLabel();
  const t = useT('core.ui');
  const [switching, setSwitching] = useState(false);

  const currentId = currentTenant?.id ?? '';
  const tenants = useMemo(
    () => (availableTenants.length > 1
      ? availableTenants.map((tenant) => ({ id: tenant.id, name: tenant.name, current: tenant.id === currentId }))
      : []),
    [availableTenants, currentId],
  );

  // As telas do histórico são do escritório anterior: a troca volta ao menu, e não para uma delas.
  const changeTenant = useCallback((tenantId: string) => {
    if (tenantId === currentId) return;
    setSwitching(true);
    selectTenant(tenantId)
      .then(() => navigate(MOBILE_PATH, { replace: true }))
      .catch(() => notify(t('phone.more.switch-failed'), 'error'))
      .finally(() => setSwitching(false));
  }, [currentId, selectTenant, navigate, notify, t]);

  const openFullVersion = useCallback(() => {
    saveShellPreference('full');
    navigate('/app');
  }, [navigate]);

  return {
    name: effectiveName,
    email: user?.email ?? '',
    photoURL: effectivePhotoURL,
    openProfile: useCallback(() => openTab(PROFILE_PAGE_KEY), [openTab]),
    tenants,
    switching,
    selectTenant: changeTenant,
    containerLabel: collection ? label(getDefinition(collection)?.titleSingular) : null,
    openFullVersion,
    signOut: useCallback(() => { void signOut(); }, [signOut]),
  };
};

import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../../../../stores/useAuth';
import { useNotification } from '../../../../../stores/useNotification';
import { useTenant } from '../../../../../stores/useTenant';
import { useWorkspace } from '../../../../../stores/useWorkspace';
import { useWorkingContainer } from '../../../../../stores/useWorkingContainer';
import { useScreenDefinitions } from '../../../../../stores/useScreenDefinitions';
import { AUTOMATIC_THEME, useTheme } from '../../../../../stores/useTheme';
import { saveShellPreference } from '../../../../../infrastructure/device/shellPreference';
import { MOBILE_PATH } from '../../../../../shared/constants/mobilePaths';
import { useLabel, useT } from '../../../../shared/i18n/useT';

const PROFILE_PAGE_KEY = 'profile';

/** Um tema como a lista do celular o mostra: a amostra é a mesma do menu do computador. */
export interface MobileThemeOption {
  id: string;
  label: string;
  primaryColor: string;
  backgroundColor: string;
  chosen: boolean;
}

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
  /** O nome do que está escolhido — "Automático" para quem nunca escolheu. */
  themeLabel: string;
  themeOptions: MobileThemeOption[];
  themesOpen: boolean;
  toggleThemes: () => void;
  selectTheme: (id: string) => void;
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
  const { themeId, preferred, available, setTheme } = useTheme();
  const [themesOpen, setThemesOpen] = useState(false);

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

  // A mesma escolha da barra lateral do computador, gravada na configuração da pessoa: com
  // "Automático" cada aparelho segue o próprio sistema, então uma escolha só basta (#169).
  const chosenTheme = preferred ?? AUTOMATIC_THEME;
  const themeOptions = useMemo<MobileThemeOption[]>(() => {
    const active = available.find((theme) => theme.id === themeId);
    return [
      {
        id: AUTOMATIC_THEME,
        label: label('@core.theme/theme.automatic'),
        primaryColor: active?.primaryColor ?? '',
        backgroundColor: active?.backgroundColor ?? '',
        chosen: chosenTheme === AUTOMATIC_THEME,
      },
      ...available.map((theme) => ({
        id: theme.id,
        label: label(theme.name),
        primaryColor: theme.primaryColor,
        backgroundColor: theme.backgroundColor,
        chosen: chosenTheme === theme.id,
      })),
    ];
  }, [available, themeId, chosenTheme, label]);

  // Uma escolha órfã (tema desinstalado) vale como automático, que é o que a tela está mostrando.
  const themeLabel = (themeOptions.find((option) => option.chosen) ?? themeOptions[0]).label;

  const selectTheme = useCallback((id: string) => {
    setTheme(id);
    setThemesOpen(false);
  }, [setTheme]);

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
    themeLabel,
    themeOptions,
    themesOpen,
    toggleThemes: useCallback(() => setThemesOpen((open) => !open), []),
    selectTheme,
    openFullVersion,
    signOut: useCallback(() => { void signOut(); }, [signOut]),
  };
};

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAuth } from '../../../../stores/useAuth';
import { useDI } from '../../../../infrastructure/di/useDI';
import { makeGetUsersUseCase } from '../../../../domain/usecases/users/GetUsersUseCase';
import { makeUpdateUserRoleUseCase } from '../../../../domain/usecases/users/UpdateUserRoleUseCase';
import { makeSetUserDisabledUseCase } from '../../../../domain/usecases/users/SetUserDisabledUseCase';
import { makeGetAllTenantsUseCase } from '../../../../domain/usecases/tenants/GetAllTenantsUseCase';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import { makeGetRegistrationPolicyUseCase } from '../../../../domain/usecases/registration/GetRegistrationPolicyUseCase';
import { makeUpdateRegistrationPolicyUseCase } from '../../../../domain/usecases/registration/UpdateRegistrationPolicyUseCase';
import { useNotification } from '../../../../stores/useNotification';
import type { AppUser, Tenant, UserRole } from '../../../../domain/entities';
import type { RegistrationPolicy } from '../../../../domain/schema/registration';
import type { FilterDef, FilterToken } from '../../../components/ui/CompositeFilter';
import type { SearchSelectOption } from '../../../components/ui/SearchSelect';
import { useLocale } from '../../../../stores/useLocale';
import { localeDisplayName } from '../../../../domain/schema/i18n/localeFormat';

import { useT, useLabel } from '../../../shared/i18n/useT';
export interface UsersTabViewModel {
  loading: boolean;
  error: string | null;
  filterTokens: FilterToken[];
  filterDefs: FilterDef[];
  savedFiltersScreenKey: string;
  searchTerm: string;
  filteredUsers: AppUser[];
  totalCount: number;
  savingUserId: string | null;
  currentUserId: string | null;
  setFilterTokens: (tokens: FilterToken[]) => void;
  handleRoleChange: (userId: string, role: UserRole) => Promise<void>;
  /** O que a instalação faz com quem chega pela primeira vez; `null` enquanto carrega ou se não foi lido. */
  blockNewAccounts: boolean | null;
  blockAutomaticOrganizations: boolean | null;
  savingRegistration: boolean;
  setBlockNewAccounts: (block: boolean) => Promise<void>;
  setBlockAutomaticOrganizations: (block: boolean) => Promise<void>;
  /** O idioma com que o escritório novo nasce; `''` = nenhum escolhido, `null` enquanto carrega. */
  newOrganizationsLocale: string | null;
  newOrganizationsLocaleOptions: SearchSelectOption[];
  setNewOrganizationsLocale: (locale: string) => Promise<void>;
  /** A conta cuja situação vai mudar (#121), enquanto a confirmação está aberta. */
  statusTarget: AppUser | null;
  statusChanging: boolean;
  /** A confirmação reativa — e não desativa — a conta. */
  enabling: boolean;
  /** O texto da confirmação, com os escritórios de que a conta é dona quando ela vai ser desativada. */
  statusMessage: string;
  /** Ninguém desativa a própria conta — o servidor recusa, e a tela nem oferece. */
  canChangeStatus: (user: AppUser) => boolean;
  requestStatusChange: (userId: string) => void;
  cancelStatusChange: () => void;
  confirmStatusChange: () => void;
}

const STATUS_DISABLED = 'disabled';
const STATUS_ACTIVE = 'active';
const statusOf = (user: AppUser): string => (user.disabled ? STATUS_DISABLED : STATUS_ACTIVE);

/** O valor do seletor para "nenhum idioma escolhido" — o escritório novo nasce como antes. */
const NO_LOCALE = '';

export const useUsersTabViewModel = (): UsersTabViewModel => {
  const t = useT('core.admin');
  const tt = useT('core.tenant');
  const label = useLabel();
  const { user } = useAuth();
  const { userRepository, registrationPolicyRepository, tenantRepository } = useDI();
  const { notify } = useNotification();
  const { available: availableLocales } = useLocale();

  const [users, setUsers] = useState<AppUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterTokens, setFilterTokens] = useState<FilterToken[]>([]);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [policy, setPolicy] = useState<RegistrationPolicy | null>(null);
  const [savingRegistration, setSavingRegistration] = useState(false);
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [statusTargetId, setStatusTargetId] = useState<string | null>(null);
  const [statusChanging, setStatusChanging] = useState(false);

  const getUsersUseCase = useMemo(() => makeGetUsersUseCase(userRepository), [userRepository]);
  const updateRoleUseCase = useMemo(() => makeUpdateUserRoleUseCase(userRepository), [userRepository]);
  const setUserDisabledUseCase = useMemo(() => makeSetUserDisabledUseCase(userRepository), [userRepository]);
  const getAllTenantsUseCase = useMemo(() => makeGetAllTenantsUseCase(tenantRepository), [tenantRepository]);
  const getRegistrationPolicyUseCase = useMemo(
    () => makeGetRegistrationPolicyUseCase(registrationPolicyRepository),
    [registrationPolicyRepository],
  );
  const updateRegistrationPolicyUseCase = useMemo(
    () => makeUpdateRegistrationPolicyUseCase(registrationPolicyRepository),
    [registrationPolicyRepository],
  );

  useEffect(() => {
    getRegistrationPolicyUseCase.execute()
      .then(setPolicy)
      .catch(() => notify(t('access.registration.load-failed'), 'error'));
  }, [getRegistrationPolicyUseCase, notify, t]);

  const changePolicy = useCallback(async (change: Partial<RegistrationPolicy>, doneKey: string) => {
    if (!user) return;
    setSavingRegistration(true);
    try {
      await updateRegistrationPolicyUseCase.execute(change, user.id);
      setPolicy((current) => (current ? { ...current, ...change } : current));
      notify(t(doneKey), 'success');
    } catch {
      notify(t('access.registration.update-failed'), 'error');
    } finally {
      setSavingRegistration(false);
    }
  }, [updateRegistrationPolicyUseCase, user, notify, t]);

  const setBlockNewAccounts = useCallback(
    (block: boolean) => changePolicy(
      { acceptNewAccounts: !block },
      block ? 'access.registration.blocked' : 'access.registration.opened',
    ),
    [changePolicy],
  );

  const setBlockAutomaticOrganizations = useCallback(
    (block: boolean) => changePolicy(
      { selfServiceTenants: !block },
      block ? 'access.registration.organizations.blocked' : 'access.registration.organizations.opened',
    ),
    [changePolicy],
  );

  const setNewOrganizationsLocale = useCallback(
    (locale: string) => changePolicy(
      { defaultLocale: locale === NO_LOCALE ? null : locale },
      'access.registration.locale.saved',
    ),
    [changePolicy],
  );

  /**
   * Os idiomas que ESTE escritório tem instalados, mais o já escolhido: o escritório novo só tem a
   * interface traduzida se receber o pacote de idioma, e quem escolhe está olhando para os pacotes que
   * conhece. O já gravado entra mesmo sem pacote aqui — a escolha vale pela forma, e sumir do seletor
   * a esconderia de quem precisa desfazê-la.
   */
  const newOrganizationsLocaleOptions = useMemo<SearchSelectOption[]>(() => {
    const chosen = policy?.defaultLocale;
    const locales = chosen && !availableLocales.includes(chosen) ? [...availableLocales, chosen] : availableLocales;
    return [
      { value: NO_LOCALE, label: t('access.registration.locale.none') },
      ...locales.map((locale) => ({ value: locale, label: localeDisplayName(locale) })),
    ];
  }, [availableLocales, policy?.defaultLocale, t]);

  useEffect(() => {
    getUsersUseCase.execute()
      .then(setUsers)
      .catch(() => setError(t('access.users.load-failed')))
      .finally(() => setLoading(false));
  }, [getUsersUseCase, t]);

  // Só para dizer, ao desativar, de quais escritórios a conta é dona; sem a lista, a confirmação não os cita.
  useEffect(() => {
    getAllTenantsUseCase.execute().then(setTenants).catch(() => undefined);
  }, [getAllTenantsUseCase]);

  const filterDefs = useMemo<FilterDef[]>(() => [
    {
      key: 'search',
      label: t('core.ui/filter.search'),
      type: 'text',
      placeholder: t('access.users.filter.search.placeholder'),
    },
    {
      key: 'status',
      label: tt('account.status'),
      type: 'select',
      options: [
        { value: STATUS_ACTIVE, label: tt('account.status.active') },
        { value: STATUS_DISABLED, label: tt('account.status.disabled') },
      ],
    },
  ], [t, tt]);

  const tokenMap = useMemo(() => {
    const map: Record<string, string[]> = {};
    filterTokens.forEach((token) => { map[token.key] = token.values; });
    return map;
  }, [filterTokens]);

  const filteredUsers = useMemo(() => {
    const searchQ = (tokenMap['search']?.[0] ?? '').toLowerCase();
    const statuses = tokenMap['status'] ?? [];
    return users.filter(
      (u) =>
        (!searchQ || u.displayName.toLowerCase().includes(searchQ) || u.email.toLowerCase().includes(searchQ))
        && (statuses.length === 0 || statuses.includes(statusOf(u))),
    );
  }, [users, tokenMap]);

  const handleRoleChange = useCallback(
    async (userId: string, role: UserRole) => {
      setSavingUserId(userId);
      try {
        await updateRoleUseCase.execute(userId, role);
        setUsers((prev) =>
          prev.map((u) => (u.id === userId ? { ...u, role } : u)),
        );
      } catch {
        setError(t('access.users.role-update-failed'));
      } finally {
        setSavingUserId(null);
      }
    },
    [updateRoleUseCase, t],
  );

  const searchTerm = tokenMap['search']?.[0] ?? '';

  const statusTarget = useMemo(() => users.find((u) => u.id === statusTargetId) ?? null, [users, statusTargetId]);
  const enabling = !!statusTarget?.disabled;

  const statusMessage = useMemo(() => {
    if (!statusTarget) return '';
    if (enabling) return tt('account.enable.message', { name: statusTarget.displayName });
    const message = tt('account.disable.message', { name: statusTarget.displayName });
    const owned = tenants.filter((tenant) => tenant.ownerId === statusTarget.id).map((tenant) => tenant.name);
    return owned.length === 0
      ? message
      : `${message} ${tt('account.disable.owner-warning', { organizations: owned.join(', ') })}`;
  }, [statusTarget, enabling, tenants, tt]);

  const confirmStatusChange = useCallback(() => {
    if (!statusTarget || statusChanging) return;
    const userId = statusTarget.id;
    const disable = !statusTarget.disabled;
    setStatusChanging(true);
    setUserDisabledUseCase.execute(userId, disable)
      .then(() => {
        setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, disabled: disable } : u)));
        notify(tt(disable ? 'account.disabled.done' : 'account.enabled.done'), 'success');
      })
      .catch((cause: unknown) => notify(label(
        cause instanceof Error && cause.message.startsWith('@') ? cause.message : '@core.tenant/account.disable.failed',
        errorParamsOf(cause),
      ), 'error'))
      .finally(() => {
        setStatusChanging(false);
        setStatusTargetId(null);
      });
  }, [statusTarget, statusChanging, setUserDisabledUseCase, notify, tt, label]);

  const currentUserId = user?.id ?? null;
  const canChangeStatus = useCallback((target: AppUser) => target.id !== currentUserId, [currentUserId]);

  return {
    loading,
    error,
    filterTokens,
    filterDefs,
    savedFiltersScreenKey: 'access-management',
    searchTerm,
    filteredUsers,
    totalCount: users.length,
    savingUserId,
    currentUserId,
    setFilterTokens,
    handleRoleChange,
    blockNewAccounts: policy ? !policy.acceptNewAccounts : null,
    blockAutomaticOrganizations: policy ? !policy.selfServiceTenants : null,
    savingRegistration,
    setBlockNewAccounts,
    setBlockAutomaticOrganizations,
    newOrganizationsLocale: policy ? policy.defaultLocale ?? NO_LOCALE : null,
    newOrganizationsLocaleOptions,
    setNewOrganizationsLocale,
    statusTarget,
    statusChanging,
    enabling,
    statusMessage,
    canChangeStatus,
    requestStatusChange: setStatusTargetId,
    cancelStatusChange: () => setStatusTargetId(null),
    confirmStatusChange,
  };
};

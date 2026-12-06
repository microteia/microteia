import { useState, useEffect, useMemo, useCallback } from 'react';
import { useDI } from '../../../../infrastructure/di/useDI';
import { useNotification } from '../../../../stores/useNotification';
import { makeGetAllTenantsUseCase } from '../../../../domain/usecases/tenants/GetAllTenantsUseCase';
import { makeUpdateTenantMemberLimitUseCase } from '../../../../domain/usecases/tenants/UpdateTenantMemberLimitUseCase';
import { makeUpdateTenantUseCase } from '../../../../domain/usecases/tenants/UpdateTenantUseCase';
import { makeCreateOrganizationUseCase } from '../../../../domain/usecases/tenants/CreateOrganizationUseCase';
import {
  makeDeleteOrganizationUseCase,
  makeGetTenantMembersUseCase,
  makeSetOrganizationSuspendedUseCase,
  makeTransferTenantOwnershipUseCase,
} from '../../../../domain/usecases/tenants/ManageTenantMembersUseCase';
import { errorParamsOf } from '../../../../domain/errors/LocalizedError';
import { makeListPlansUseCase } from '../../../../domain/usecases/plans/PlanUseCases';
import type { Plan, Tenant, TenantMember } from '../../../../domain/entities';
import type { FilterDef, FilterToken } from '../../../components/ui/CompositeFilter';
import type { SearchSelectOption } from '../../../components/ui/SearchSelect';
import { organizationStatusOf } from '../../../../domain/schema/organizationStatus';

import { useT, useLabel } from '../../../shared/i18n/useT';
export interface OfficesTabViewModel {
  loading: boolean;
  error: string | null;
  filterTokens: FilterToken[];
  filterDefs: FilterDef[];
  savedFiltersScreenKey: string;
  searchTerm: string;
  filteredTenants: Tenant[];
  totalCount: number;
  savingTenantId: string | null;
  /** Por escritório: os planos oferecidos mais o atual dele, mesmo arquivado ou não cadastrado. */
  planOptionsByTenant: Record<string, SearchSelectOption[]>;
  planDrafts: Record<string, string>;
  memberLimitDrafts: Record<string, string>;
  setFilterTokens: (tokens: FilterToken[]) => void;
  handlePlanChange: (tenantId: string, plan: string) => Promise<void>;
  handleMemberLimitDraftChange: (tenantId: string, value: string) => void;
  handleMemberLimitCommit: (tenantId: string) => Promise<void>;
  createOpen: boolean;
  createName: string;
  createOwnerEmail: string;
  creating: boolean;
  createError: string | null;
  canCreate: boolean;
  openCreate: () => void;
  closeCreate: () => void;
  setCreateName: (value: string) => void;
  setCreateOwnerEmail: (value: string) => void;
  submitCreate: () => void;
  /** O escritório cuja posse está sendo passada (#121); `null` = modal fechado. */
  transferTenant: Tenant | null;
  transferOwnerName: string;
  transferOptions: SearchSelectOption[];
  transferNewOwnerId: string;
  /** O nome do membro escolhido, para o aviso do que a troca faz; `''` enquanto ninguém foi escolhido. */
  transferNewOwnerName: string;
  transferLoading: boolean;
  transferring: boolean;
  transferError: string | null;
  canTransfer: boolean;
  openTransfer: (tenantId: string) => void;
  closeTransfer: () => void;
  setTransferNewOwnerId: (userId: string) => void;
  submitTransfer: () => void;
  /** O escritório que está para ser suspenso ou reativado (#121); `null` = confirmação fechada. */
  statusTarget: Tenant | null;
  statusChanging: boolean;
  /** A confirmação aberta é de reativar (o escritório está suspenso), e não de suspender. */
  reactivating: boolean;
  isSuspended: (tenant: Tenant) => boolean;
  requestStatusChange: (tenantId: string) => void;
  cancelStatusChange: () => void;
  confirmStatusChange: () => void;
  /** Marcado para exclusão (#121): sem ação nenhuma até sumir da lista. */
  isDeleting: (tenant: Tenant) => boolean;
  /** O escritório que está para ser excluído; `null` = confirmação fechada. */
  deleteTarget: Tenant | null;
  deleteConfirmName: string;
  setDeleteConfirmName: (name: string) => void;
  requestDelete: (tenantId: string) => void;
  cancelDelete: () => void;
  confirmDelete: () => void;
}

/** O valor do seletor para "sem plano" — `SearchSelect` não distingue `null` de "nada escolhido". */
const NO_PLAN = '__no-plan__';

export const useOfficesTabViewModel = (): OfficesTabViewModel => {
  const t = useT('core.admin');
  const tt = useT('core.tenant');
  const label = useLabel();
  const { tenantRepository, planRepository } = useDI();
  const { notify } = useNotification();

  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterTokens, setFilterTokens] = useState<FilterToken[]>([]);
  const [savingTenantId, setSavingTenantId] = useState<string | null>(null);
  const [planDrafts, setPlanDrafts] = useState<Record<string, string>>({});
  const [plans, setPlans] = useState<Plan[]>([]);
  const [memberLimitDrafts, setMemberLimitDrafts] = useState<Record<string, string>>({});

  const getAllTenantsUseCase = useMemo(() => makeGetAllTenantsUseCase(tenantRepository), [tenantRepository]);
  const listPlansUseCase = useMemo(() => makeListPlansUseCase(planRepository), [planRepository]);
  const updateMemberLimitUseCase = useMemo(() => makeUpdateTenantMemberLimitUseCase(tenantRepository), [tenantRepository]);
  const updateTenantUseCase = useMemo(() => makeUpdateTenantUseCase(tenantRepository), [tenantRepository]);
  const createOrganizationUseCase = useMemo(() => makeCreateOrganizationUseCase(tenantRepository), [tenantRepository]);
  const getMembersUseCase = useMemo(() => makeGetTenantMembersUseCase(tenantRepository), [tenantRepository]);
  const transferOwnershipUseCase = useMemo(() => makeTransferTenantOwnershipUseCase(tenantRepository), [tenantRepository]);
  const setSuspendedUseCase = useMemo(() => makeSetOrganizationSuspendedUseCase(tenantRepository), [tenantRepository]);
  const deleteOrganizationUseCase = useMemo(() => makeDeleteOrganizationUseCase(tenantRepository), [tenantRepository]);

  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deleteRunning, setDeleteRunning] = useState(false);

  const [statusTargetId, setStatusTargetId] = useState<string | null>(null);
  const [statusChanging, setStatusChanging] = useState(false);

  // A posse só passa a quem já é membro: o modal oferece os membros do escritório, menos o dono.
  const [transferTenantId, setTransferTenantId] = useState<string | null>(null);
  const [transferMembers, setTransferMembers] = useState<TenantMember[]>([]);
  const [transferNewOwnerId, setTransferNewOwnerId] = useState('');
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  // O escritório aberto em nome de alguém — o único caminho quando a instalação desligou o autocadastro.
  const [createOpen, setCreateOpen] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createOwnerEmail, setCreateOwnerEmail] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  /**
   * O plano arquivado não é OFERECIDO (#24), mas o escritório que já está nele continua vendo o nome
   * dele — senão o seletor ficaria em branco e pareceria sem plano. O mesmo para um id que nenhum
   * documento explica: aparece como está, para o `SYSTEM` saber que precisa escolher outro.
   */
  const planOptionsByTenant = useMemo<Record<string, SearchSelectOption[]>>(() => {
    const byId = new Map(plans.map((plan) => [plan.id, plan]));
    const offered: SearchSelectOption[] = [
      { value: NO_PLAN, label: t('access.plan.none') },
      ...plans
        .filter((plan) => !plan.archived)
        .map((plan) => ({ value: plan.id, label: label(plan.name) }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    ];
    return Object.fromEntries(tenants.map((tenant) => {
      if (!tenant.plan || offered.some((option) => option.value === tenant.plan)) return [tenant.id, offered];
      const current = byId.get(tenant.plan);
      const extra = current
        ? { value: current.id, label: t('access.plans.archived-suffix', { name: label(current.name) }) }
        : { value: tenant.plan, label: t('access.plans.unknown', { id: tenant.plan }) };
      return [tenant.id, [...offered, extra]];
    }));
  }, [plans, tenants, t, label]);

  const applyList = useCallback((list: Tenant[]) => {
    setTenants(list);
    setPlanDrafts(Object.fromEntries(list.map((t) => [t.id, t.plan ?? NO_PLAN])));
    setMemberLimitDrafts(
      Object.fromEntries(list.map((t) => [t.id, t.memberLimit === null ? '' : String(t.memberLimit)])),
    );
  }, []);

  useEffect(() => {
    Promise.all([getAllTenantsUseCase.execute(), listPlansUseCase.execute()])
      .then(([list, registered]) => {
        setPlans(registered);
        applyList(list);
      })
      .catch(() => setError(t('access.offices.load-failed')))
      .finally(() => setLoading(false));
  }, [getAllTenantsUseCase, listPlansUseCase, applyList, t]);

  const filterDefs = useMemo<FilterDef[]>(() => [
    {
      key: 'search',
      label: t('core.ui/filter.search'),
      type: 'text',
      placeholder: t('access.offices.filter.search.placeholder'),
    },
    {
      key: 'status',
      label: tt('organization.status'),
      type: 'select',
      options: [
        { value: 'active', label: tt('organization.status.active') },
        { value: 'suspended', label: tt('organization.status.suspended') },
      ],
    },
  ], [t, tt]);

  const tokenMap = useMemo(() => {
    const map: Record<string, string[]> = {};
    filterTokens.forEach((token) => { map[token.key] = token.values; });
    return map;
  }, [filterTokens]);

  const filteredTenants = useMemo(() => {
    const searchQ = (tokenMap['search']?.[0] ?? '').toLowerCase();
    const statuses = tokenMap['status'] ?? [];
    return tenants.filter((t) => (!searchQ || t.name.toLowerCase().includes(searchQ))
      && (statuses.length === 0 || statuses.includes(organizationStatusOf(t))));
  }, [tenants, tokenMap]);

  /**
   * Trocar o plano SUGERE o limite padrão dele, gravado junto — e o limite continua editável ao lado.
   * Sair de todo plano mantém o limite que o escritório tinha: "sem plano" não diz limite nenhum.
   */
  const handlePlanChange = useCallback(async (tenantId: string, choice: string) => {
    const tenant = tenants.find((t) => t.id === tenantId);
    const plan = choice === NO_PLAN ? null : choice;
    if (!tenant || tenant.plan === plan) return;

    const memberLimit = plan === null
      ? tenant.memberLimit
      : plans.find((candidate) => candidate.id === plan)?.memberLimit ?? null;
    setPlanDrafts((prev) => ({ ...prev, [tenantId]: choice }));
    setSavingTenantId(tenantId);
    try {
      await updateTenantUseCase.execute(tenantId, { plan, memberLimit });
      setTenants((prev) => prev.map((t) => (t.id === tenantId ? { ...t, plan, memberLimit } : t)));
      setMemberLimitDrafts((prev) => ({ ...prev, [tenantId]: memberLimit === null ? '' : String(memberLimit) }));
      notify(t('access.plan.updated'), 'success');
    } catch {
      notify(t('access.plan.update-failed'), 'error');
      setPlanDrafts((prev) => ({ ...prev, [tenantId]: tenant.plan ?? NO_PLAN }));
    } finally {
      setSavingTenantId(null);
    }
  }, [tenants, plans, updateTenantUseCase, notify, t]);

  const handleMemberLimitDraftChange = useCallback((tenantId: string, value: string) => {
    setMemberLimitDrafts((prev) => ({ ...prev, [tenantId]: value }));
  }, []);

  const handleMemberLimitCommit = useCallback(async (tenantId: string) => {
    const tenant = tenants.find((t) => t.id === tenantId);
    if (!tenant) return;

    const raw = (memberLimitDrafts[tenantId] ?? '').trim();
    let parsed: number | null;
    if (raw === '') {
      parsed = null;
    } else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0) {
        notify(t('access.member-limit.invalid'), 'error');
        setMemberLimitDrafts((prev) => ({ ...prev, [tenantId]: tenant.memberLimit === null ? '' : String(tenant.memberLimit) }));
        return;
      }
      parsed = n;
    }

    if (parsed === tenant.memberLimit) return;

    setSavingTenantId(tenantId);
    try {
      await updateMemberLimitUseCase.execute(tenantId, parsed);
      setTenants((prev) => prev.map((t) => (t.id === tenantId ? { ...t, memberLimit: parsed } : t)));
      notify(t('access.member-limit.updated'), 'success');
    } catch {
      notify(t('access.member-limit.update-failed'), 'error');
      setMemberLimitDrafts((prev) => ({ ...prev, [tenantId]: tenant.memberLimit === null ? '' : String(tenant.memberLimit) }));
    } finally {
      setSavingTenantId(null);
    }
  }, [tenants, memberLimitDrafts, updateMemberLimitUseCase, notify, t]);

  const submitCreate = useCallback(() => {
    if (createName.trim() === '' || createOwnerEmail.trim() === '' || creating) return;
    setCreating(true);
    setCreateError(null);
    createOrganizationUseCase.execute(createName, createOwnerEmail)
      .then(() => getAllTenantsUseCase.execute())
      .then((list) => {
        applyList(list);
        setCreateOpen(false);
        setCreateName('');
        setCreateOwnerEmail('');
        notify(t('access.offices.create.done'), 'success');
      })
      .catch((cause: unknown) => setCreateError(label(
        cause instanceof Error && cause.message.startsWith('@') ? cause.message : '@core.admin/access.offices.create.failed',
        errorParamsOf(cause),
      )))
      .finally(() => setCreating(false));
  }, [createName, createOwnerEmail, creating, createOrganizationUseCase, getAllTenantsUseCase, applyList, notify, t, label]);

  const transferTenant = useMemo(
    () => tenants.find((tenant) => tenant.id === transferTenantId) ?? null,
    [tenants, transferTenantId],
  );

  const transferOwnerName = useMemo(() => {
    if (!transferTenant) return '';
    const owner = transferMembers.find((member) => member.userId === transferTenant.ownerId);
    return owner ? `${owner.displayName} (${owner.email})` : transferTenant.ownerId;
  }, [transferTenant, transferMembers]);

  const transferOptions = useMemo<SearchSelectOption[]>(
    () => transferMembers
      .filter((member) => member.userId !== transferTenant?.ownerId)
      .map((member) => ({ value: member.userId, label: `${member.displayName} (${member.email})` }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    [transferMembers, transferTenant],
  );

  const openTransfer = useCallback((tenantId: string) => {
    setTransferTenantId(tenantId);
    setTransferMembers([]);
    setTransferNewOwnerId('');
    setTransferError(null);
    setTransferLoading(true);
    getMembersUseCase.execute(tenantId)
      .then(setTransferMembers)
      .catch(() => setTransferError(tt('member.transfer.load-failed')))
      .finally(() => setTransferLoading(false));
  }, [getMembersUseCase, tt]);

  const closeTransfer = useCallback(() => setTransferTenantId(null), []);

  const submitTransfer = useCallback(() => {
    if (!transferTenantId || transferNewOwnerId === '' || transferring) return;
    const tenantId = transferTenantId;
    const newOwnerId = transferNewOwnerId;
    setTransferring(true);
    setTransferError(null);
    transferOwnershipUseCase.execute(tenantId, newOwnerId)
      .then(() => {
        setTenants((prev) => prev.map((tenant) => (tenant.id === tenantId ? { ...tenant, ownerId: newOwnerId } : tenant)));
        setTransferTenantId(null);
        notify(tt('member.transferred'), 'success');
      })
      .catch((cause: unknown) => setTransferError(label(
        cause instanceof Error && cause.message.startsWith('@') ? cause.message : '@core.tenant/member.transfer.failed',
        errorParamsOf(cause),
      )))
      .finally(() => setTransferring(false));
  }, [transferTenantId, transferNewOwnerId, transferring, transferOwnershipUseCase, notify, tt, label]);

  const statusTarget = useMemo(
    () => tenants.find((tenant) => tenant.id === statusTargetId) ?? null,
    [tenants, statusTargetId],
  );

  const confirmStatusChange = useCallback(() => {
    if (!statusTarget || statusChanging) return;
    const tenantId = statusTarget.id;
    const suspend = organizationStatusOf(statusTarget) !== 'suspended';
    setStatusChanging(true);
    setSuspendedUseCase.execute(tenantId, suspend)
      .then(() => {
        const status = suspend ? 'suspended' as const : 'active' as const;
        setTenants((prev) => prev.map((tenant) => (tenant.id === tenantId ? { ...tenant, status } : tenant)));
        notify(tt(suspend ? 'organization.suspended.done' : 'organization.reactivated.done'), 'success');
      })
      .catch((cause: unknown) => notify(label(
        cause instanceof Error && cause.message.startsWith('@') ? cause.message : '@core.tenant/organization.suspend.failed',
        errorParamsOf(cause),
      ), 'error'))
      .finally(() => {
        setStatusChanging(false);
        setStatusTargetId(null);
      });
  }, [statusTarget, statusChanging, setSuspendedUseCase, notify, tt, label]);

  const searchTerm = tokenMap['search']?.[0] ?? '';

  const deleteTarget = useMemo(
    () => tenants.find((tenant) => tenant.id === deleteTargetId) ?? null,
    [tenants, deleteTargetId],
  );

  const requestDelete = useCallback((tenantId: string) => {
    setDeleteConfirmName('');
    setDeleteTargetId(tenantId);
  }, []);

  const cancelDelete = useCallback(() => setDeleteTargetId(null), []);

  // O servidor confere o nome; aqui ele só segura o clique até alguém ter digitado alguma coisa.
  const confirmDelete = useCallback(() => {
    if (!deleteTarget || deleteRunning || deleteConfirmName.trim() === '') return;
    const tenantId = deleteTarget.id;
    setDeleteRunning(true);
    deleteOrganizationUseCase.execute(tenantId, deleteConfirmName)
      .then(() => {
        setTenants((prev) => prev.map((tenant) => (tenant.id === tenantId ? { ...tenant, deleting: true } : tenant)));
        notify(tt('organization.delete.started'), 'success');
        setDeleteTargetId(null);
      })
      .catch((cause: unknown) => notify(label(
        cause instanceof Error && cause.message.startsWith('@') ? cause.message : '@core.tenant/organization.delete.failed',
        errorParamsOf(cause),
      ), 'error'))
      .finally(() => setDeleteRunning(false));
  }, [deleteTarget, deleteRunning, deleteConfirmName, deleteOrganizationUseCase, notify, tt, label]);

  return {
    loading,
    error,
    filterTokens,
    filterDefs,
    savedFiltersScreenKey: 'access-management-offices',
    searchTerm,
    filteredTenants,
    totalCount: tenants.length,
    savingTenantId,
    planOptionsByTenant,
    planDrafts,
    memberLimitDrafts,
    setFilterTokens,
    handlePlanChange,
    handleMemberLimitDraftChange,
    handleMemberLimitCommit,
    createOpen,
    createName,
    createOwnerEmail,
    creating,
    createError,
    canCreate: createName.trim() !== '' && createOwnerEmail.trim() !== '' && !creating,
    openCreate: () => {
      setCreateError(null);
      setCreateOpen(true);
    },
    closeCreate: () => setCreateOpen(false),
    setCreateName,
    setCreateOwnerEmail,
    submitCreate,
    transferTenant,
    transferOwnerName,
    transferOptions,
    transferNewOwnerId,
    transferNewOwnerName: transferOptions.find((option) => option.value === transferNewOwnerId)?.label ?? '',
    transferLoading,
    transferring,
    transferError,
    canTransfer: transferNewOwnerId !== '' && !transferring && !transferLoading,
    openTransfer,
    closeTransfer,
    setTransferNewOwnerId,
    submitTransfer,
    statusTarget,
    statusChanging,
    reactivating: !!statusTarget && organizationStatusOf(statusTarget) === 'suspended',
    isSuspended: (tenant) => organizationStatusOf(tenant) === 'suspended',
    requestStatusChange: setStatusTargetId,
    cancelStatusChange: () => setStatusTargetId(null),
    confirmStatusChange,
    isDeleting: (tenant) => tenant.deleting === true,
    deleteTarget,
    deleteConfirmName,
    setDeleteConfirmName,
    requestDelete,
    cancelDelete,
    confirmDelete,
  };
};

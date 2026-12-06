import React from 'react';
import { RiAddLine, RiBuilding2Line } from 'react-icons/ri';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { Input, InputGroup, Label, ErrorMessage } from '../../../components/ui/Input';
import { Spinner } from '../../../components/ui/Spinner';
import { useOfficesTabViewModel } from './OfficesTab.viewmodel';
import { CompositeFilter } from '../../../components/ui/CompositeFilter';
import { SearchSelect } from '../../../components/ui/SearchSelect';
import { Badge } from '../../../components/ui/Badge';
import { ConfirmModal } from '../../../components/ui/ConfirmModal';
import { useTheme } from 'styled-components';
import { S } from './OfficesTab.styles';

import { useT, useLocaleFormat } from '../../../shared/i18n/useT';

export const OfficesTabView: React.FC = () => {
  const t = useT('core.admin');
  const tt = useT('core.tenant');
  const theme = useTheme();
  const { formatDate } = useLocaleFormat();
  const vm = useOfficesTabViewModel();

  return (
    <S.Body>
      <S.Toolbar>
        <CompositeFilter
          defs={vm.filterDefs}
          tokens={vm.filterTokens}
          onChange={vm.setFilterTokens}
          placeholder={t('access.offices.filter.placeholder')}
          screenKey={vm.savedFiltersScreenKey}
        />
        <S.Count>
          {t('access.offices.count', { shown: vm.filteredTenants.length, count: vm.totalCount })}
        </S.Count>
        <Button type="button" size="sm" onClick={vm.openCreate}>
          <RiAddLine /> {t('access.offices.create')}
        </Button>
      </S.Toolbar>

      {vm.createOpen && (
        <Modal title={t('access.offices.create.title')} onClose={vm.closeCreate}>
          <S.CreateForm>
            <S.CreateHint>{t('access.offices.create.hint')}</S.CreateHint>
            <InputGroup>
              <Label htmlFor="new-office-name">{t('access.offices.create.name')}</Label>
              <Input id="new-office-name" value={vm.createName} onChange={(event) => vm.setCreateName(event.target.value)} />
            </InputGroup>
            <InputGroup>
              <Label htmlFor="new-office-owner">{t('access.offices.create.owner')}</Label>
              <Input
                id="new-office-owner"
                type="email"
                value={vm.createOwnerEmail}
                onChange={(event) => vm.setCreateOwnerEmail(event.target.value)}
              />
            </InputGroup>
            {vm.createError && <ErrorMessage role="alert">{vm.createError}</ErrorMessage>}
            <S.CreateActions>
              <Button type="button" variant="ghost" onClick={vm.closeCreate}>{t('access.offices.create.cancel')}</Button>
              <Button type="button" onClick={vm.submitCreate} disabled={!vm.canCreate}>{t('access.offices.create.confirm')}</Button>
            </S.CreateActions>
          </S.CreateForm>
        </Modal>
      )}

      {vm.transferTenant && (
        <Modal title={tt('member.transfer.title')} onClose={vm.closeTransfer}>
          <S.CreateForm>
            <S.CreateHint>{vm.transferTenant.name}</S.CreateHint>
            {vm.transferLoading ? (
              <Spinner size={24} />
            ) : (
              <>
                <S.CreateHint>{tt('member.transfer.current-owner', { name: vm.transferOwnerName })}</S.CreateHint>
                {vm.transferOptions.length === 0 ? (
                  <S.CreateHint>{tt('member.transfer.no-candidates')}</S.CreateHint>
                ) : (
                  <InputGroup>
                    <Label>{tt('member.transfer.new-owner')}</Label>
                    <SearchSelect
                      options={vm.transferOptions}
                      value={vm.transferNewOwnerId}
                      onChange={vm.setTransferNewOwnerId}
                      placeholder={tt('member.transfer.new-owner.placeholder')}
                    />
                  </InputGroup>
                )}
                {vm.transferNewOwnerName !== '' && (
                  <S.CreateHint>{tt('member.transfer.message', { name: vm.transferNewOwnerName })}</S.CreateHint>
                )}
              </>
            )}
            {vm.transferError && <ErrorMessage role="alert">{vm.transferError}</ErrorMessage>}
            <S.CreateActions>
              <Button type="button" variant="ghost" onClick={vm.closeTransfer}>{t('access.offices.create.cancel')}</Button>
              <Button type="button" onClick={vm.submitTransfer} disabled={!vm.canTransfer}>{tt('member.transfer.confirm')}</Button>
            </S.CreateActions>
          </S.CreateForm>
        </Modal>
      )}

      <ConfirmModal
        isOpen={!!vm.statusTarget}
        onConfirm={vm.confirmStatusChange}
        onCancel={vm.cancelStatusChange}
        title={tt(vm.reactivating ? 'organization.reactivate.title' : 'organization.suspend.title')}
        message={tt(
          vm.reactivating ? 'organization.reactivate.message' : 'organization.suspend.message',
          { name: vm.statusTarget?.name ?? '' },
        )}
        confirmLabel={tt(vm.reactivating ? 'organization.reactivate' : 'organization.suspend')}
        variant={vm.reactivating ? 'default' : 'danger'}
      />

      <ConfirmModal
        isOpen={!!vm.deleteTarget}
        onConfirm={vm.confirmDelete}
        onCancel={vm.cancelDelete}
        title={tt('organization.delete.title')}
        message={tt('organization.delete.message', { name: vm.deleteTarget?.name ?? '' })}
        confirmLabel={tt('organization.delete')}
        variant="danger"
        inputValue={vm.deleteConfirmName}
        inputPlaceholder={tt('organization.delete.placeholder')}
        onInputChange={vm.setDeleteConfirmName}
      />

      {vm.loading ? (
        <S.EmptyState>
          <Spinner size={32} />
        </S.EmptyState>
      ) : vm.error ? (
        <S.EmptyState>
          <S.EmptyText>{vm.error}</S.EmptyText>
        </S.EmptyState>
      ) : vm.filteredTenants.length === 0 ? (
        <S.EmptyState>
          <S.EmptyIcon><RiBuilding2Line /></S.EmptyIcon>
          <S.EmptyText>
            {t(vm.searchTerm ? 'access.offices.none-found' : 'access.offices.empty')}
          </S.EmptyText>
        </S.EmptyState>
      ) : (
        <S.TableCard>
          <S.Table>
            <S.Thead>
              <tr>
                <S.Th>{t('access.column.office')}</S.Th>
                <S.Th>{t('access.column.created-at')}</S.Th>
                <S.Th>{t('access.column.plan')}</S.Th>
                <S.Th>{t('access.column.members')}</S.Th>
                <S.Th>{t('access.column.member-limit')}</S.Th>
                <S.Th>{tt('organization.status')}</S.Th>
                <S.Th>{tt('member.owner')}</S.Th>
              </tr>
            </S.Thead>
            <S.Tbody>
              {vm.filteredTenants.map((tenant) => (
                <S.Tr key={tenant.id}>
                  <S.Td>
                    <S.OfficeName>{tenant.name}</S.OfficeName>
                  </S.Td>
                  <S.Td>
                    <S.DateText>{formatDate(tenant.createdAt)}</S.DateText>
                  </S.Td>
                  <S.Td>
                    <S.PlanCell>
                      <SearchSelect
                        options={vm.planOptionsByTenant[tenant.id] ?? []}
                        value={vm.planDrafts[tenant.id] ?? ''}
                        onChange={(val) => {
                          if (val) void vm.handlePlanChange(tenant.id, val);
                        }}
                        placeholder={t('access.plan.placeholder')}
                      />
                    </S.PlanCell>
                  </S.Td>
                  <S.Td>
                    <S.MemberCount>{tenant.memberCount}</S.MemberCount>
                  </S.Td>
                  <S.Td>
                    <S.LimitCell>
                      <S.LimitInput
                        type="number"
                        min={0}
                        step={1}
                        value={vm.memberLimitDrafts[tenant.id] ?? ''}
                        placeholder={t('access.member-limit.placeholder')}
                        onChange={(e) => vm.handleMemberLimitDraftChange(tenant.id, e.target.value)}
                        onBlur={() => void vm.handleMemberLimitCommit(tenant.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.currentTarget.blur();
                        }}
                      />
                      {vm.savingTenantId === tenant.id ? (
                        <S.SavingIndicator>{t('access.saving')}</S.SavingIndicator>
                      ) : (
                        <S.LimitHint>
                          {t(vm.memberLimitDrafts[tenant.id]
                            ? 'access.member-limit.members'
                            : 'access.member-limit.unlimited')}
                        </S.LimitHint>
                      )}
                    </S.LimitCell>
                  </S.Td>
                  <S.Td>
                    {vm.isDeleting(tenant) ? (
                      <Badge color={theme.colors.danger}>{tt('organization.status.deleting')}</Badge>
                    ) : (
                      <S.StatusCell>
                        <Badge color={vm.isSuspended(tenant) ? theme.colors.danger : theme.colors.success}>
                          {tt(vm.isSuspended(tenant) ? 'organization.status.suspended' : 'organization.status.active')}
                        </Badge>
                        <Button type="button" size="sm" variant="ghost" onClick={() => vm.requestStatusChange(tenant.id)}>
                          {tt(vm.isSuspended(tenant) ? 'organization.reactivate' : 'organization.suspend')}
                        </Button>
                        {vm.isSuspended(tenant) && (
                          <Button type="button" size="sm" variant="ghost" onClick={() => vm.requestDelete(tenant.id)}>
                            {tt('organization.delete')}
                          </Button>
                        )}
                      </S.StatusCell>
                    )}
                  </S.Td>
                  <S.Td>
                    {!vm.isDeleting(tenant) && (
                      <Button type="button" size="sm" variant="ghost" onClick={() => vm.openTransfer(tenant.id)}>
                        {tt('member.transfer.title')}
                      </Button>
                    )}
                  </S.Td>
                </S.Tr>
              ))}
            </S.Tbody>
          </S.Table>
        </S.TableCard>
      )}
    </S.Body>
  );
};

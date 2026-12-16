import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useTenant } from '../../stores/useTenant';
import { TENANT_LINK_PARAM } from '../../domain/schema/recordLink';

export interface TenantLink {
  /** O escritório que o link pede, quando ele traz um (`?tenant=`). */
  linkTenant: string | null;
  /** O app está trocando para ele: nada do link abre antes, ou abriria no escritório errado. */
  switchingTenant: boolean;
}

/**
 * O link pode trazer o ESCRITÓRIO: o push e o e-mail de um escritório não podem abrir o registro no outro.
 * As duas cascas passam por aqui. Escritório de que a pessoa não é membro não troca nada: o link abre no
 * atual, em vez de esperar para sempre.
 */
export const useTenantLink = (): TenantLink => {
  const { search } = useLocation();
  const { currentTenant, availableTenants, selectTenant } = useTenant();
  const linkTenant = new URLSearchParams(search).get(TENANT_LINK_PARAM);
  const [refusedTenant, setRefusedTenant] = useState<string | null>(null);
  const switchingTenant = !!linkTenant && !!currentTenant && linkTenant !== currentTenant.id
    && linkTenant !== refusedTenant && availableTenants.some((tenant) => tenant.id === linkTenant);

  useEffect(() => {
    if (!switchingTenant || !linkTenant) return;
    selectTenant(linkTenant).catch(() => setRefusedTenant(linkTenant));
  }, [switchingTenant, linkTenant, selectTenant]);

  return { linkTenant, switchingTenant };
};

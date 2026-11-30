import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDI } from '../../../infrastructure/di/useDI';
import { useTenant } from '../../../stores/useTenant';
import { declaredAggregationSignatures, planAggregateBackfill } from '../../../domain/schema/aggregateBackfill';
import type { AggregateBackfillPlan, AggregateBackfillState } from '../../../domain/schema/aggregateBackfill';
import { aggregateBackfillNotice } from '../../../domain/services/aggregateBackfillNotice';
import type { AggregateBackfillNotice } from '../../../domain/services/aggregateBackfillNotice';
import { rollupBackfillNotice } from '../../../domain/services/rollupBackfillNotice';
import { declaredRollupSignatures, planRollupBackfill, readRollups, rollupFieldInfoOf } from '../../../domain/schema/rollupSpec';
import type { IAggregateBackfillRepository } from '../../../domain/repositories/IAggregateBackfillRepository';
import type { ScreenDefinition } from '../../../domain/entities';
import { screenDataCollection } from '../../../domain/services/screenDataCollection';
import { useLabel, useT } from '../i18n/useT';

export interface AggregateBackfillNoticeView {
  message: string;
  variant: 'info' | 'warning';
}

interface JobSnapshot {
  key: string;
  state: AggregateBackfillState | null;
}

interface BackfillJobNoticeOptions {
  repository: IAggregateBackfillRepository;
  /** O que a tela declara agora: chave → assinatura. */
  declared: Record<string, string>;
  plan: (declared: Record<string, string>, state: AggregateBackfillState | null, now: number) => AggregateBackfillPlan;
  notice: (state: AggregateBackfillState | null) => AggregateBackfillNotice | null;
}

/**
 * Um job de preenchimento de uma tela, visto da listagem dela — o dos agregados e o dos rollups (#62), que
 * são a mesma máquina.
 *
 * Duas coisas, e nenhuma é um botão. A primeira é o AVISO: uma passada em curso explica o campo vazio,
 * uma bloqueada diz qual declaração corrigir, uma com falhas conta os registros. A segunda é a
 * CONFERÊNCIA: quando a tela declara o que o job ainda não preencheu — o caso do escritório que já tinha
 * agregados antes de o recálculo existir, em que nenhuma tela muda depois da atualização, ou de uma passada
 * parada — o próprio app pede ao servidor que a ponha em marcha. É o molde de `syncTenantPermissions`: o
 * primeiro que abre a tela cura o escritório inteiro.
 */
const useBackfillJobNotice = (
  definition: ScreenDefinition | null,
  { repository, declared, plan, notice }: BackfillJobNoticeOptions,
): AggregateBackfillNoticeView | null => {
  const { currentTenant } = useTenant();
  const t = useT('core.records');

  const tenantId = currentTenant?.id ?? null;
  // O job é da COLEÇÃO, que é a chave que o servidor grava — não da chave da tela.
  const table = definition ? screenDataCollection(definition) : null;
  const jobKey = tenantId && table ? `${tenantId}/${table}` : null;

  const [snapshot, setSnapshot] = useState<JobSnapshot | null>(null);
  const requested = useRef<string | null>(null);

  useEffect(() => {
    if (!tenantId || !table || !jobKey) return undefined;
    return repository.subscribe(tenantId, table, (state) => setSnapshot({ key: jobKey, state }));
  }, [repository, tenantId, table, jobKey]);

  const job = snapshot && snapshot.key === jobKey ? snapshot : null;

  useEffect(() => {
    if (!tenantId || !job) return;
    const next = plan(declared, job.state, Date.now());
    if (next.kind !== 'start' && next.kind !== 'nudge') return;

    // Uma chamada por situação: a resposta do servidor chega pelo próprio job, e uma chamada que
    // falhou não é repetida a cada atualização dele.
    const marker = `${job.key}:${next.kind}:${JSON.stringify(declared)}`;
    if (requested.current === marker) return;
    requested.current = marker;
    repository.reconcile(tenantId).catch(() => undefined);
  }, [repository, tenantId, job, declared, plan]);

  return useMemo(() => {
    const found = notice(job?.state ?? null);
    return found ? { message: t(found.messageKey, found.params), variant: found.variant } : null;
  }, [job, notice, t]);
};

/** O recálculo dos agregados de uma tela. */
export const useAggregateBackfillNotice = (
  definition: ScreenDefinition | null,
): AggregateBackfillNoticeView | null => {
  const { aggregateBackfillRepository } = useDI();
  const label = useLabel();
  const declared = useMemo(() => declaredAggregationSignatures(definition?.fields ?? []), [definition]);
  const notice = useCallback(
    (state: AggregateBackfillState | null) => aggregateBackfillNotice(state, (key: string): string =>
      label(definition?.fields.find((field) => field.key === key)?.label ?? key)),
    [definition, label],
  );
  return useBackfillJobNotice(definition, {
    repository: aggregateBackfillRepository,
    declared,
    plan: planAggregateBackfill,
    notice,
  });
};

/**
 * O preenchimento dos rollups de uma tela (#62). A declaração vale pelos campos que a tela TEM — a mesma
 * leitura do servidor, ou a conferência pediria para sempre um rollup que ele descarta.
 */
export const useRollupBackfillNotice = (
  definition: ScreenDefinition | null,
): AggregateBackfillNoticeView | null => {
  const { rollupBackfillRepository } = useDI();
  const declared = useMemo(
    () => declaredRollupSignatures(readRollups(definition?.rollups, (definition?.fields ?? []).map(rollupFieldInfoOf))),
    [definition],
  );
  return useBackfillJobNotice(definition, {
    repository: rollupBackfillRepository,
    declared,
    plan: planRollupBackfill,
    notice: rollupBackfillNotice,
  });
};

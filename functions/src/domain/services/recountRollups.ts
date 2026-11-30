import { createHash } from 'crypto';
import type { IRollupRepository, RollupGroupRef } from '../repositories/IRollupRepository';
import type { IScreenDefinitionProvider } from '../repositories/IScreenDefinitionProvider';
import {
  rollupGroupFilters,
  rollupGroupIdentity,
  rollupGroupsToRecount,
  rollupSignature,
} from '../schema/rollupSpec';
import type { RollupGroupValues, RollupSpec } from '../schema/rollupSpec';

export interface RollupRecountDeps {
  screenProvider: IScreenDefinitionProvider;
  rollupRepository: IRollupRepository;
}

const digest = (text: string, length: number): string =>
  createHash('sha256').update(text).digest('hex').slice(0, length);

/** Resumo da assinatura que vai em cada grupo — o JSON inteiro repetido em cada documento seria só peso. */
export const rollupSignatureHash = (rollup: RollupSpec): string => digest(rollupSignature(rollup), 16);

/**
 * O endereço de um grupo. O id é um resumo, e não os valores escritos por extenso: um valor do grupo pode
 * ter `/`, que o Firestore não aceita num id, e o id tem teto de tamanho que quatro textos longos passam.
 */
export const rollupGroupRef = (
  collection: string,
  rollup: RollupSpec,
  values: RollupGroupValues,
): RollupGroupRef => {
  const signatureHash = rollupSignatureHash(rollup);
  return {
    id: digest(JSON.stringify([collection, rollup.name, signatureHash, rollupGroupIdentity(values)]), 40),
    collection,
    rollup: rollup.name,
    signatureHash,
    groupBy: rollup.groupBy,
    values,
  };
};

/** Reconta UM grupo no banco e grava o resultado, se ele for o mais novo. */
export const recountRollupGroup = (
  repository: IRollupRepository,
  tenantId: string,
  collection: string,
  rollup: RollupSpec,
  values: RollupGroupValues,
  pass?: number,
) =>
  repository.recountGroup(
    tenantId,
    rollupGroupRef(collection, rollup, values),
    rollupGroupFilters(rollup, values),
    rollup.measures,
    pass,
  );

/**
 * Reconta os grupos que a gravação de um registro mexeu, em todos os rollups da coleção dele. Não
 * distingue de onde veio a gravação — formulário, importação, automação, script, agente —, porque é o
 * gatilho do documento que chama.
 *
 * A falha SOBE: o gatilho tem `retry`, e recontar de novo é seguro. Um grupo que ficasse com o número de
 * antes só seria corrigido na próxima gravação dele, que pode não vir.
 */
export const recountRollupsForRecordChange = async (
  tenantId: string,
  collection: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  deps: RollupRecountDeps,
): Promise<number> => {
  const ctx = await deps.screenProvider.getSchemaContext(tenantId);
  const rollups = ctx.screens.get(collection)?.rollups ?? [];
  let recounted = 0;
  for (const rollup of rollups) {
    for (const values of rollupGroupsToRecount(rollup, before, after)) {
      await recountRollupGroup(deps.rollupRepository, tenantId, collection, rollup, values);
      recounted += 1;
    }
  }
  return recounted;
};

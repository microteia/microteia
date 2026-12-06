// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/organizationStatus.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * A situação do escritório (#121). Ausente é ATIVO: os escritórios de antes não precisam de migração.
 *
 * O escritório suspenso não perde nada — reativar devolve tudo como estava. Quem suspende é só o
 * administrador global, pela callable `setOrganizationSuspended`; as regras negam o campo a qualquer
 * cliente, como negam `ownerId`.
 *
 * A suspensão é MATERIALIZADA no documento de cada membro (`suspended: true`, com `permissions: []`),
 * pela mesma rotina que materializa as permissões. É o que deixa as regras do Storage dentro do teto de
 * duas leituras: elas já leem o documento de membro, e não leriam o do escritório.
 */
export type OrganizationStatus = 'active' | 'suspended';

export const organizationStatusOf = (data: unknown): OrganizationStatus =>
  data !== null && typeof data === 'object' && (data as Record<string, unknown>).status === 'suspended'
    ? 'suspended'
    : 'active';

/** O campo do documento de membro que carrega a suspensão materializada. */
export const MEMBER_SUSPENDED_FIELD = 'suspended';

/**
 * O escritório está sendo EXCLUÍDO (#121): a callable `deleteOrganization` marca, com `deletingAt` e
 * `deletingBy`, e a varredura `sweepDeletedOrganizations` apaga. Só um escritório suspenso recebe a marca,
 * e ela não se desfaz — reativar é recusado.
 */
export const ORGANIZATION_DELETING_FIELD = 'deleting';

export const organizationDeletingOf = (data: unknown): boolean =>
  data !== null && typeof data === 'object' && (data as Record<string, unknown>)[ORGANIZATION_DELETING_FIELD] === true;

/**
 * Quanto a varredura espera depois da marca antes de apagar o primeiro documento. Precisa passar do cache
 * de 60 s com que o servidor lê a situação do escritório: antes disso, uma instância que ainda não viu a
 * marca deixaria passar o gatilho de um documento apagado.
 */
export const ORGANIZATION_DELETION_GRACE_MS = 3 * 60_000;

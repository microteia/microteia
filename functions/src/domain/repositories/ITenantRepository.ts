import type { Tenant } from '../entities/Tenant';

export interface AddTenantMemberInput {
  userId: string;
  /** Os perfis de acesso do membro NESTE escritório. Vazio = entra sem poder nada até receber um. */
  roleIds: string[];
  displayName: string;
  email: string;
  photoURL: string | null;
  addedBy: string;
}

export interface CreateTenantInput {
  name: string;
  ownerId: string;
  email: string;
  plan: string | null;
  memberLimit: number | null;
  /** O prefixo de tudo o que o escritório vai criar, gravado em `settings/tenant` junto com o escritório. */
  artifactPrefix: string;
}

export interface ITenantRepository {
  getById(tenantId: string): Promise<Tenant | null>;
  createTenant(data: CreateTenantInput): Promise<Tenant>;
  addMemberIfWithinLimit(tenantId: string, member: AddTenantMemberInput): Promise<void>;
  /** Um escritório de que esta conta é dona — é como o bootstrap retomado acha o que já abriu. */
  findOwnedTenantId(ownerId: string): Promise<string | null>;
  hasMember(tenantId: string, userId: string): Promise<boolean>;
  removeMember(tenantId: string, userId: string, removedBy: string): Promise<void>;
  /** Os escritórios de que a conta é DONA (#121), com o nome e a marca de exclusão. */
  listOwnedBy(userId: string): Promise<Array<{ tenantId: string; name: string; deleting: boolean; suspended: boolean }>>;
  /**
   * Passa o escritório a um membro dele e devolve quem era o dono. A posse só anda por aqui: o
   * escritório nunca fica sem dono, e quem remove alguém nunca vira dono por tabela (#121).
   */
  transferOwnership(tenantId: string, newOwnerId: string): Promise<{ previousOwnerId: string }>;
  /**
   * Suspende ou reativa o escritório (#121) e carimba o mesmo estado em cada convite do portal. Devolve
   * `false` quando ele já estava assim — nada é gravado, e nada é auditado.
   */
  setSuspended(tenantId: string, suspended: boolean, actorId: string): Promise<boolean>;
  /**
   * Marca o escritório para exclusão (#121): `deleting`, `deletingAt`, `deletingBy`. Só o suspenso; o já
   * marcado devolve `false`. Quem apaga é a varredura.
   */
  markDeleting(tenantId: string, actorId: string): Promise<boolean>;
  /** Os escritórios marcados para exclusão, com a hora da marca (`null` enquanto o servidor não a carimbou). */
  listDeleting(): Promise<Array<{ tenantId: string; deletingAt: number | null }>>;
}

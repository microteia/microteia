import type { MemberMfaRequirement } from '../schema/memberMfa';

export interface TenantMemberInfo {
  role: string | null;
  displayName: string;
}

/**
 * O que decide o acesso de um membro, numa leitura só do documento dele: o conjunto materializado e a
 * exigência de segundo fator — os dois campos que as Security Rules também leem.
 */
/**
 * As duas digitais carimbadas com o conjunto materializado: a do catálogo de código e a do que o plano
 * nega. `plan` ausente é vazio — o membro de antes do plano configurável.
 */
export interface MemberPermissionStamps {
  catalog: string | null;
  plan: string;
}

export interface MemberAccess {
  userId: string;
  displayName: string;
  email: string;
  roleIds: string[];
  permissions: string[];
  mfa: MemberMfaRequirement | null;
  /**
   * Até quando (epoch em ms) o teto do plano não vale para este membro — a janela de instalação das
   * extensões padrão do escritório novo, só do dono (#28). Ausente fora dela.
   */
  planDeferredUntil?: number;
  /** O escritório está suspenso (#121) — materializado no documento de membro, como as permissões. */
  suspended?: boolean;
  /** A suspensão vem da CONTA, desativada pelo administrador da instalação (#121) — não do escritório. */
  accountDisabled?: boolean;
}

export interface ITenantMemberRepository {
  isMember(tenantId: string, userId: string): Promise<boolean>;
  getMemberRole(tenantId: string, userId: string): Promise<string | null>;
  /** O papel e o NOME de quem age — uma leitura só, para quem precisa dos dois. */
  getMember(tenantId: string, userId: string): Promise<TenantMemberInfo | null>;
  /**
   * As permissões EFETIVAS já materializadas no documento de membro — as mesmas que as Security
   * Rules leem. Vazio quando o membro não existe: a ausência não concede nada.
   */
  getMemberPermissions(tenantId: string, userId: string): Promise<string[]>;
  /**
   * As digitais com que este membro foi materializado pela última vez: a do catálogo de código (`null`
   * quando ele nunca o foi — e a ausência é o que faz um escritório recém-criado se compor sozinho; ver
   * `KERNEL_CATALOG_FINGERPRINT`) e a do que o plano do escritório nega (`planStamp`).
   */
  getMemberStamps(tenantId: string, userId: string): Promise<MemberPermissionStamps>;
  /** `null` quando não é membro. */
  getMemberAccess(tenantId: string, userId: string): Promise<MemberAccess | null>;
  listMemberAccess(tenantId: string): Promise<MemberAccess[]>;
  /**
   * Marca (ou desmarca) a conta desativada nestes escritórios (#121). Desativar grava junto a suspensão
   * e o conjunto vazio — as regras param de conceder na mesma escrita, sem esperar a materialização.
   * Reativar só tira a marca: o gatilho de membro recompõe o resto. Escritório de que a pessoa não é
   * mais membro é ignorado.
   */
  setAccountDisabled(tenantIds: string[], userId: string, disabled: boolean): Promise<void>;
}

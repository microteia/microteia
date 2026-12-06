import type { UserInfo } from '../entities/UserInfo';

export interface CreateUserInput {
  email: string;
  displayName: string;
  photoURL: string | null;
  /**
   * `portal` quando a conta nasceu de um convite do portal; `invitation` quando a instalação desligou o
   * autocadastro de escritório (`system/registration.selfServiceTenants` falso). Nas duas, a conta não ganha escritório
   * próprio — e o carimbo é o que diz ao navegador que o provisionamento terminou mesmo assim.
   */
  origin?: 'portal' | 'invitation';
}

/**
 * O que a criação fez. `firstUser`: a primeira conta da instalação, que nasce `SYSTEM`. `resumed`: a conta
 * já existia, criada por uma entrega anterior do gatilho que caiu antes de terminar o provisionamento.
 */
export interface CreatedUser {
  firstUser: boolean;
  resumed?: boolean;
}

/** A conta como `users/{uid}` a guarda — o bastante para abrir um escritório em nome dela. */
export interface StoredUser {
  userId: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  origin: 'portal' | 'invitation' | null;
}

export interface IUserRepository {
  getUserInfo(userId: string): Promise<UserInfo>;
  /**
   * O papel GLOBAL que vale agora: a conta desativada (#121) não tem nenhum — é aqui que o `SYSTEM`
   * desativado deixa de ser administrador em toda callable, pelo token de uma hora que ainda carrega.
   */
  getUserRole(userId: string): Promise<string | null>;
  /** A conta foi desativada pelo administrador da instalação (#121). Inexistente não é desativada. */
  isDisabled(userId: string): Promise<boolean>;
  /**
   * Grava a desativação em `users/{uid}` — `disabled`, `disabledAt`, `disabledBy`; reativar apaga os
   * três. Devolve se mudou algo e os escritórios da conta, lidos na mesma transação. Conta inexistente é
   * `null`.
   */
  setDisabled(userId: string, disabled: boolean, actorId: string): Promise<{ changed: boolean; tenantIds: string[] } | null>;
  /** `users/{uid}` existe — a conta já foi admitida pelo bootstrap. */
  exists(userId: string): Promise<boolean>;
  /** Quem, entre estas contas, é o administrador global (`role: 'SYSTEM'`, e ativa) — numa leitura só. */
  getSystemAccounts(userIds: string[]): Promise<Set<string>>;
  /**
   * Idempotente — não sobrescreve. A conta nasce com o provisionamento PENDENTE; devolve `null` se ela já
   * existe e o provisionamento terminou, e `resumed` se ele ficou pela metade. A PRIMEIRA conta da
   * instalação também fecha a trava de contas novas (`system/registration`), na mesma transação.
   */
  createUserIfMissing(userId: string, data: CreateUserInput): Promise<CreatedUser | null>;
  /** Tira a marca de provisionamento pendente — o último passo do bootstrap. */
  finishProvisioning(userId: string): Promise<void>;
  /**
   * Carimba a origem DEPOIS da criação. Existe para `invitation`: só a transação de criação sabe se a
   * conta é a primeira da instalação — que ganha escritório mesmo com o autocadastro desligado —, então
   * o carimbo não pode ir junto com ela.
   */
  setOrigin(userId: string, origin: 'invitation'): Promise<void>;
  /** A conta pelo e-mail, exato e depois em minúsculas — é como o cadastro o gravou. */
  findByEmail(email: string): Promise<StoredUser | null>;
  /** Os escritórios de que a pessoa participa (`users/{uid}.tenantIds`). */
  getTenantIds(userId: string): Promise<string[]>;
  /** Idempotente — não sobrescreve se o documento já existir. */
  createUserProfileIfMissing(userId: string): Promise<void>;
}

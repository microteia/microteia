import { describe, expect, it, vi } from 'vitest';
import { makeBootstrapUserUseCase } from './BootstrapUserUseCase';
import type { IUserRepository } from '../repositories/IUserRepository';
import type { IRegistrationRepository } from '../repositories/IRegistrationRepository';
import type { CreateTenantInput, ITenantRepository } from '../repositories/ITenantRepository';
import { isArtifactPrefix } from '../schema/plugin/artifactPrefix';

const setup = (alreadyProvisioned = false, firstUser = false) => {
  const created: CreateTenantInput[] = [];
  const users = {
    exists: vi.fn(async () => alreadyProvisioned),
    createUserIfMissing: vi.fn(async () => (alreadyProvisioned ? null : { firstUser })),
    createUserProfileIfMissing: vi.fn(async () => undefined),
    setOrigin: vi.fn(async () => undefined),
    finishProvisioning: vi.fn(async () => undefined),
  } as unknown as IUserRepository;
  const tenants = {
    createTenant: vi.fn(async (input: CreateTenantInput) => {
      created.push(input);
      return { id: 't1' };
    }),
    addMemberIfWithinLimit: vi.fn(async () => undefined),
    findOwnedTenantId: vi.fn(async () => null as string | null),
    hasMember: vi.fn(async () => false),
  } as unknown as ITenantRepository;
  return { users, tenants, created };
};

const input = { userId: 'u1', email: 'ana@x.com', displayName: 'Ana', photoURL: null };

describe('BootstrapUserUseCase', () => {
  it('o escritório nasce com um prefixo sorteado, no formato', async () => {
    const { users, tenants, created } = setup();

    await makeBootstrapUserUseCase(users, tenants, () => 0).execute(input);

    expect(created[0].artifactPrefix).toBe('aaaa');
    expect(isArtifactPrefix(created[0].artifactPrefix)).toBe(true);
  });

  it('com o sorteio de verdade, o prefixo tem quatro letras minúsculas', async () => {
    const { users, tenants, created } = setup();

    await makeBootstrapUserUseCase(users, tenants).execute(input);

    expect(created[0].artifactPrefix).toMatch(/^[a-z]{4}$/);
  });

  it('quem chega por convite do portal não ganha escritório próprio', async () => {
    const { users, tenants, created } = setup();
    const invites = { hasInvite: vi.fn(async (email: string) => email === 'ana@x.com') };

    await makeBootstrapUserUseCase(users, tenants, Math.random, invites).execute({ ...input, email: ' Ana@X.com ' });

    expect(created).toHaveLength(0);
    expect(users.createUserIfMissing).toHaveBeenCalledWith('u1', expect.objectContaining({ origin: 'portal' }));
    expect(users.createUserProfileIfMissing).toHaveBeenCalled();
  });

  it('a conta aberta por um provedor do portal, sem e-mail, também não ganha escritório', async () => {
    const { users, tenants, created } = setup();
    const invites = { hasInvite: vi.fn(async () => false) };

    await makeBootstrapUserUseCase(users, tenants, Math.random, invites)
      .execute({ userId: 'portal-id-abc', email: '', displayName: 'Bia', photoURL: null });

    expect(created).toHaveLength(0);
    expect(users.createUserIfMissing).toHaveBeenCalledWith('portal-id-abc', expect.objectContaining({ origin: 'portal' }));
    expect(invites.hasInvite).not.toHaveBeenCalled();
  });

  it('usuário já provisionado não cria outro escritório', async () => {
    const { users, tenants, created } = setup(true);

    await makeBootstrapUserUseCase(users, tenants).execute(input);

    expect(created).toHaveLength(0);
  });

  const policy = (acceptNewAccounts: boolean, selfServiceTenants: boolean) => ({
    getPolicy: vi.fn(async () => ({ acceptNewAccounts, selfServiceTenants, defaultExtensions: [], defaultLocale: null, defaultPlanId: null })),
    refuse: vi.fn(async () => undefined),
  } satisfies IRegistrationRepository);

  it('o idioma e as extensões padrão são fixados ANTES de o dono entrar — o navegador as lê na primeira carga', async () => {
    const { users, tenants } = setup();
    const order: string[] = [];
    vi.mocked(tenants.addMemberIfWithinLimit).mockImplementation(async () => { order.push('member'); });
    const officeDefaults = { execute: vi.fn(async (tenantId: string) => { order.push(`defaults:${tenantId}`); }) };

    await makeBootstrapUserUseCase(users, tenants, () => 0, undefined, undefined, officeDefaults).execute(input);

    expect(order).toEqual(['defaults:t1', 'member']);
  });

  describe('autocadastro de escritório desligado (system/registration.selfServiceTenants falso)', () => {
    it('a conta nova não ganha escritório, e o carimbo diz que o provisionamento terminou', async () => {
      const { users, tenants, created } = setup();

      await makeBootstrapUserUseCase(users, tenants, Math.random, undefined, policy(true, false)).execute(input);

      expect(created).toHaveLength(0);
      expect(tenants.addMemberIfWithinLimit).not.toHaveBeenCalled();
      expect(users.setOrigin).toHaveBeenCalledWith('u1', 'invitation');
      expect(users.createUserProfileIfMissing).toHaveBeenCalledWith('u1');
    });

    it('a PRIMEIRA conta da instalação ganha escritório mesmo assim — sem ela não haveria nenhum', async () => {
      const { users, tenants, created } = setup(false, true);

      await makeBootstrapUserUseCase(users, tenants, Math.random, undefined, policy(true, false)).execute(input);

      expect(created).toHaveLength(1);
      expect(users.setOrigin).not.toHaveBeenCalled();
    });

    it('ligado (o padrão), nada muda', async () => {
      const { users, tenants, created } = setup();

      await makeBootstrapUserUseCase(users, tenants).execute(input);

      expect(created).toHaveLength(1);
      expect(users.setOrigin).not.toHaveBeenCalled();
    });
  });

  describe('trava de contas novas', () => {
    it('fechada, a conta nova é recusada e não ganha documento nem escritório', async () => {
      const { users, tenants, created } = setup();
      const registration = policy(false, true);

      await makeBootstrapUserUseCase(users, tenants, Math.random, undefined, registration).execute(input);

      expect(registration.refuse).toHaveBeenCalledWith({ userId: 'u1', email: 'ana@x.com' });
      expect(users.createUserIfMissing).not.toHaveBeenCalled();
      expect(created).toHaveLength(0);
    });

    it('fechada, o convidado do portal entra mesmo assim — o escritório autorizou a entrada dele', async () => {
      const { users, tenants } = setup();
      const registration = policy(false, true);
      const invites = { hasInvite: vi.fn(async () => true) };

      await makeBootstrapUserUseCase(users, tenants, Math.random, invites, registration).execute(input);

      expect(registration.refuse).not.toHaveBeenCalled();
      expect(users.createUserIfMissing).toHaveBeenCalledWith('u1', expect.objectContaining({ origin: 'portal' }));
    });

    it('o gatilho entregue de novo, depois de a trava fechar, não apaga a conta já admitida', async () => {
      const { users, tenants } = setup(true);
      const registration = policy(false, true);

      await makeBootstrapUserUseCase(users, tenants, Math.random, undefined, registration).execute(input);

      expect(registration.refuse).not.toHaveBeenCalled();
    });

    it('aberta, nada muda', async () => {
      const { users, tenants, created } = setup();
      const registration = policy(true, true);

      await makeBootstrapUserUseCase(users, tenants, Math.random, undefined, registration).execute(input);

      expect(registration.refuse).not.toHaveBeenCalled();
      expect(created).toHaveLength(1);
    });
  });

  /**
   * O gatilho é reentregue (#109). Uma queda entre criar a conta e abrir o escritório deixava a conta sem
   * escritório: a reentrega achava a conta e saía.
   */
  describe('reentrega depois de uma queda no meio (#109)', () => {
    const resumed = (tenants: ITenantRepository, users: IUserRepository) => {
      vi.mocked(users.createUserIfMissing).mockResolvedValue({ firstUser: false, resumed: true });
      return makeBootstrapUserUseCase(users, tenants, () => 0);
    };

    it('o provisionamento só é dado por concluído no fim, depois de o dono entrar', async () => {
      const { users, tenants } = setup();
      const order: string[] = [];
      vi.mocked(tenants.addMemberIfWithinLimit).mockImplementation(async () => { order.push('member'); });
      vi.mocked(users.finishProvisioning).mockImplementation(async () => { order.push('finish'); });

      await makeBootstrapUserUseCase(users, tenants).execute(input);

      expect(order).toEqual(['member', 'finish']);
    });

    it('a falha no meio não dá o provisionamento por concluído', async () => {
      const { users, tenants } = setup();
      vi.mocked(tenants.addMemberIfWithinLimit).mockRejectedValue(new Error('caiu'));

      await expect(makeBootstrapUserUseCase(users, tenants).execute(input)).rejects.toThrow('caiu');

      expect(users.finishProvisioning).not.toHaveBeenCalled();
    });

    it('sem escritório aberto ainda, abre um', async () => {
      const { users, tenants, created } = setup();

      await resumed(tenants, users).execute(input);

      expect(created).toHaveLength(1);
      expect(tenants.addMemberIfWithinLimit).toHaveBeenCalledWith('t1', expect.objectContaining({ userId: 'u1' }));
      expect(users.finishProvisioning).toHaveBeenCalledWith('u1');
    });

    it('com o escritório aberto e o dono fora, reaproveita o escritório e põe o dono dentro', async () => {
      const { users, tenants, created } = setup();
      vi.mocked(tenants.findOwnedTenantId).mockResolvedValue('t-antes');

      await resumed(tenants, users).execute(input);

      expect(created).toHaveLength(0);
      expect(tenants.addMemberIfWithinLimit).toHaveBeenCalledWith('t-antes', expect.objectContaining({ userId: 'u1' }));
      expect(users.finishProvisioning).toHaveBeenCalledWith('u1');
    });

    it('com o dono já dentro, só dá o provisionamento por concluído', async () => {
      const { users, tenants, created } = setup();
      vi.mocked(tenants.findOwnedTenantId).mockResolvedValue('t-antes');
      vi.mocked(tenants.hasMember).mockResolvedValue(true);

      await resumed(tenants, users).execute(input);

      expect(created).toHaveLength(0);
      expect(tenants.addMemberIfWithinLimit).not.toHaveBeenCalled();
      expect(users.finishProvisioning).toHaveBeenCalledWith('u1');
    });

    it('a conta já provisionada não refaz nada', async () => {
      const { users, tenants } = setup(true);

      await makeBootstrapUserUseCase(users, tenants).execute(input);

      expect(users.createUserProfileIfMissing).not.toHaveBeenCalled();
      expect(users.finishProvisioning).not.toHaveBeenCalled();
    });
  });
});

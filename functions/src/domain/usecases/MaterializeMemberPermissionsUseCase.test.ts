import { describe, it, expect } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import type { PermissionCatalog } from '../schema/access';
import { buildPermissionCatalog } from '../schema/access';
import type { PermissionCatalogCache } from '../../data/services/PermissionCatalogCache';
import { KERNEL_CATALOG_FINGERPRINT } from '../schema/access';
import { makeMaterializeMemberPermissionsUseCase } from './MaterializeMemberPermissionsUseCase';
import type { MemberMfaPolicy } from '../schema/memberMfa';
import { DEFAULT_MEMBER_MFA_POLICY } from '../schema/memberMfa';
import { planDefinitionOf } from '../schema/plans';

type Doc = Record<string, unknown>;

interface FakeState {
  mfaPolicy?: MemberMfaPolicy;
  onboarding?: Record<string, Doc>;
  plans?: Record<string, Doc>;
  tenants: Record<string, Doc>;
  roles: Record<string, Record<string, Doc>>;
  members: Record<string, Record<string, Doc>>;
}

const fakeDb = (state: FakeState): Firestore => {
  const snapshot = (id: string, data: Doc | undefined, onUpdate: (patch: Doc) => void) => ({
    id,
    exists: data !== undefined,
    data: () => data,
    ref: { update: async (patch: Doc) => onUpdate(patch) },
  });

  return {
    doc: (path: string) => {
      const [, tenantId, sub] = path.split('/');
      const data = sub === 'extension_onboarding' ? state.onboarding?.[tenantId] : state.tenants[tenantId];
      return { get: async () => snapshot(tenantId, data, () => undefined) };
    },
    collection: (path: string) => {
      const [, tenantId, kind] = path.split('/');
      const bucket = (kind === 'roles' ? state.roles : state.members)[tenantId] ?? {};
      return {
        get: async () => ({
          docs: Object.entries(bucket).map(([id, data]) =>
            snapshot(id, data, (patch) => Object.assign(bucket[id], patch)),
          ),
        }),
      };
    },
  } as unknown as Firestore;
};

const catalog = (): PermissionCatalog =>
  buildPermissionCatalog(
    [
      {
        source: 'com.acme.finance',
        permission: { id: 'finance.write', name: 'Edit', requires: ['finance.read', 'person.read'] },
      },
    ],
    [
      { id: 'finance', name: 'Finance', deriveCrud: true },
      { id: 'person', name: 'People', deriveCrud: true },
    ],
  );

const cache = (): PermissionCatalogCache =>
  ({ get: async () => catalog(), invalidate: () => undefined }) as unknown as PermissionCatalogCache;

const baseState = (): FakeState => ({
  tenants: { t1: { ownerId: 'owner' }, t2: { ownerId: 'other-owner' } },
  roles: {
    t1: { 'r-fin': { permissions: ['finance.write'] } },
    t2: { 'r-outro': { permissions: ['person.delete'] } },
  },
  members: {
    t1: {
      owner: { userId: 'owner', roleIds: [] },
      ana: { userId: 'ana', roleIds: ['r-fin'] },
      bruno: { userId: 'bruno', roleIds: [] },
    },
    t2: { 'other-owner': { userId: 'other-owner', roleIds: [] } },
  },
});

const NOW = 1_800_000_000_000;

const run = async (state: FakeState, tenantId = 't1', userIds?: string[]) =>
  makeMaterializeMemberPermissionsUseCase(fakeDb(state), cache(), {
    get: async () => state.mfaPolicy ?? DEFAULT_MEMBER_MFA_POLICY,
  }, {
    getPlan: async (planId: string) => (state.plans?.[planId] ? planDefinitionOf(planId, state.plans[planId]) : null),
  }, () => NOW).execute({
    tenantId,
    ...(userIds ? { userIds } : {}),
  });

describe('MaterializeMemberPermissionsUseCase', () => {
  it('grava o fecho transitivo do perfil no documento do membro', async () => {
    const state = baseState();
    await run(state);
    expect(state.members.t1.ana.permissions).toEqual(['finance.read', 'finance.write', 'person.read']);
  });

  it('o DONO do escritório recebe o curinga, sem perfil nenhum', async () => {
    const state = baseState();
    await run(state);
    expect(state.members.t1.owner.permissions).toEqual(['*']);
  });

  it('membro sem perfil fica sem permissão nenhuma', async () => {
    const state = baseState();
    await run(state);
    expect(state.members.t1.bruno.permissions).toEqual([]);
  });

  it('o escritório SUSPENSO não concede nada a ninguém, nem ao dono; reativar devolve tudo (#121)', async () => {
    const state = baseState();
    await run(state);
    state.tenants.t1.status = 'suspended';
    expect(await run(state)).toBe(3);
    expect(state.members.t1.owner).toMatchObject({ permissions: [], suspended: true });
    expect(state.members.t1.ana).toMatchObject({ permissions: [], suspended: true });
    expect(await run(state)).toBe(0);

    delete state.tenants.t1.status;
    await run(state);
    expect(state.members.t1.owner).toMatchObject({ permissions: ['*'], suspended: false });
    expect(state.members.t1.ana).toMatchObject({ permissions: ['finance.read', 'finance.write', 'person.read'], suspended: false });
  });

  it('a conta DESATIVADA fica suspensa só nela, e tirar a marca recompõe (#121)', async () => {
    const state = baseState();
    await run(state);
    state.members.t1.ana.accountDisabled = true;
    expect(await run(state)).toBe(1);
    expect(state.members.t1.ana).toMatchObject({ permissions: [], suspended: true });
    expect(state.members.t1.owner.permissions).toEqual(['*']);
    expect(await run(state)).toBe(0);

    delete state.members.t1.ana.accountDisabled;
    await run(state);
    expect(state.members.t1.ana).toMatchObject({ permissions: ['finance.read', 'finance.write', 'person.read'], suspended: false });
  });

  it('o escritório ativo não ganha o campo de suspensão', async () => {
    const state = baseState();
    await run(state);
    expect(state.members.t1.ana).not.toHaveProperty('suspended');
  });

  it('é idempotente: a segunda passada não grava nada', async () => {
    const state = baseState();
    expect(await run(state)).toBe(3);
    expect(await run(state)).toBe(0);
  });

  it('quem RECEBE um perfil passa a ter o que ele dá', async () => {
    const state = baseState();
    await run(state);
    state.members.t1.bruno.roleIds = ['r-fin'];
    await run(state, 't1', ['bruno']);
    expect(state.members.t1.bruno.permissions).toEqual(['finance.read', 'finance.write', 'person.read']);
  });

  it('quem PERDE um perfil deixa de ter o que ele dava', async () => {
    const state = baseState();
    await run(state);
    state.members.t1.ana.roleIds = [];
    await run(state, 't1', ['ana']);
    expect(state.members.t1.ana.permissions).toEqual([]);
  });

  it('perfil de OUTRO escritório não concede nada', async () => {
    const state = baseState();
    state.members.t1.bruno.roleIds = ['r-outro'];
    await run(state);
    expect(state.members.t1.bruno.permissions).toEqual([]);
  });

  it('recalcular um escritório não toca nos membros do outro', async () => {
    const state = baseState();
    await run(state);
    expect(state.members.t2['other-owner'].permissions).toBeUndefined();
  });

  it('escritório inexistente não faz nada', async () => {
    const state = baseState();
    expect(await run(state, 'fantasma')).toBe(0);
  });

  it('carimba a digital do catálogo de código na MESMA escrita do conjunto', async () => {
    const state = baseState();
    await run(state);
    expect(state.members.t1.ana.permissionsCatalog).toBe(KERNEL_CATALOG_FINGERPRINT);
    expect(state.members.t1.owner.permissionsCatalog).toBe(KERNEL_CATALOG_FINGERPRINT);
  });

  /**
   * A guarda de idempotência precisa olhar o carimbo, e não só o conjunto: um kernel que mudou uma
   * dependência SEM mudar o resultado deste membro deixaria o documento com a digital velha, e o
   * front pediria a mesma recomposição a cada sessão, para sempre.
   */
  it('recompõe quem tem o conjunto certo e o carimbo velho', async () => {
    const state = baseState();
    await run(state);
    state.members.t1.ana.permissionsCatalog = 'digital-de-outra-versao';
    expect(await run(state, 't1', ['ana'])).toBe(1);
    expect(state.members.t1.ana.permissionsCatalog).toBe(KERNEL_CATALOG_FINGERPRINT);
  });

  describe('exigência de segundo fator', () => {
    const policy = (extra: Partial<MemberMfaPolicy>): MemberMfaPolicy =>
      ({ ...DEFAULT_MEMBER_MFA_POLICY, enabled: true, reverifyMinutes: 60, ...extra });

    it('sem política, nenhum documento de membro ganha o campo', async () => {
      const state = baseState();
      await run(state);
      expect(Object.values(state.members.t1).every((doc) => !('mfa' in doc))).toBe(true);
    });

    it('por PERMISSÃO olha o conjunto efetivo: a recebida por dependência também conta, e o dono entra', async () => {
      const state = baseState();
      state.mfaPolicy = policy({ permissions: ['person.read'] });
      await run(state);
      expect(state.members.t1.ana.mfa).toEqual({ maxAgeSeconds: 3600 });
      expect(state.members.t1.owner.mfa).toEqual({ maxAgeSeconds: 3600 });
      expect(state.members.t1.bruno).not.toHaveProperty('mfa');
    });

    it('por PERFIL alcança só quem o tem', async () => {
      const state = baseState();
      state.mfaPolicy = policy({ roleIds: ['r-fin'] });
      await run(state);
      expect(state.members.t1.ana.mfa).toEqual({ maxAgeSeconds: 3600 });
      expect(state.members.t1.owner).not.toHaveProperty('mfa');
    });

    it('é idempotente com a exigência, e desligar a política a retira', async () => {
      const state = baseState();
      state.mfaPolicy = policy({ everyone: true });
      expect(await run(state)).toBe(3);
      expect(await run(state)).toBe(0);

      state.mfaPolicy = { ...state.mfaPolicy, enabled: false };
      expect(await run(state)).toBe(3);
      expect(Object.values(state.members.t1).every((doc) => doc.mfa === null)).toBe(true);
      expect(await run(state)).toBe(0);
    });

    it('mudar o intervalo regrava, porque é o que a regra compara', async () => {
      const state = baseState();
      state.mfaPolicy = policy({ everyone: true });
      await run(state);
      state.mfaPolicy = policy({ everyone: true, reverifyMinutes: 15 });
      expect(await run(state, 't1', ['ana'])).toBe(1);
      expect(state.members.t1.ana.mfa).toEqual({ maxAgeSeconds: 900 });
    });
  });

  describe('teto do plano (#24)', () => {
    const withPlan = (denied: string[]): FakeState => {
      const state = baseState();
      state.tenants.t1 = { ownerId: 'owner', plan: 'starter' };
      state.plans = { starter: { name: 'Starter', deniedPermissions: denied } };
      return state;
    };

    it('o dono mantém o curinga, com a exceção do que o plano nega', async () => {
      const state = withPlan(['person.read']);
      await run(state);
      expect(state.members.t1.owner.permissions).toEqual([
        '*',
        '!finance.write',
        '!person.create',
        '!person.delete',
        '!person.read',
        '!person.update',
      ]);
    });

    it('o que depende da negada cai junto, e sai do conjunto do membro', async () => {
      const state = withPlan(['person.read']);
      await run(state);
      expect(state.members.t1.ana.permissions).toEqual([
        'finance.read',
        '!finance.write',
        '!person.create',
        '!person.delete',
        '!person.read',
        '!person.update',
      ]);
    });

    it('carimba a digital do que o plano nega', async () => {
      const state = withPlan(['person.read', 'finance.write']);
      await run(state);
      expect(state.members.t1.ana.permissionsPlan).toBe('finance.write,person.read');
    });

    it('plano sem negação, ou escritório sem plano, não acrescenta nada nem regrava quem já está certo', async () => {
      const state = withPlan([]);
      expect(await run(state)).toBe(3);
      expect(state.members.t1.owner.permissions).toEqual(['*']);
      expect(state.members.t1.owner.permissionsPlan).toBe('');
      delete state.members.t1.ana.permissionsPlan;
      expect(await run(state)).toBe(0);
    });

    it('o plano que deixa de negar devolve o que tinha tirado', async () => {
      const state = withPlan(['person.read']);
      await run(state);
      state.plans = { starter: { name: 'Starter', deniedPermissions: [] } };
      await run(state);
      expect(state.members.t1.ana.permissions).toEqual(['finance.read', 'finance.write', 'person.read']);
      expect(state.members.t1.ana.permissionsPlan).toBe('');
    });

    it('escritório apontando para um plano que não existe fica sem restrição', async () => {
      const state = baseState();
      state.tenants.t1 = { ownerId: 'owner', plan: 'apagado' };
      await run(state);
      expect(state.members.t1.owner.permissions).toEqual(['*']);
    });
  });

  describe('janela de instalação das extensões padrão (#28)', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const onboardingState = (onboarding: Doc): FakeState => {
      const state = baseState();
      state.tenants.t1 = { ownerId: 'owner', plan: 'starter' };
      state.plans = { starter: { name: 'Starter', deniedPermissions: ['person.read'] } };
      state.onboarding = { t1: onboarding };
      return state;
    };
    const deferredOf = (member: Doc): number | null =>
      (member.planDeferredUntil as { toMillis: () => number } | null | undefined)?.toMillis() ?? null;

    it('o dono que começou recebe o prazo da janela; as negações continuam gravadas', async () => {
      const state = onboardingState({ pending: ['com.acme.crm'], startedAt: NOW - 1000 });
      await run(state);
      expect(deferredOf(state.members.t1.owner)).toBe(NOW - 1000 + DAY);
      expect(state.members.t1.owner.permissions).toContain('!person.read');
    });

    it('só o dono: o membro comum não ganha janela', async () => {
      const state = onboardingState({ pending: ['com.acme.crm'], startedAt: NOW - 1000 });
      await run(state);
      expect(state.members.t1.ana.planDeferredUntil).toBeUndefined();
    });

    it('sem começo, com a lista vazia ou com o prazo vencido, não há janela', async () => {
      for (const onboarding of [
        { pending: ['com.acme.crm'] },
        { pending: [], startedAt: NOW - 1000 },
        { pending: ['com.acme.crm'], startedAt: NOW - DAY },
      ]) {
        const state = onboardingState(onboarding);
        await run(state);
        expect(deferredOf(state.members.t1.owner)).toBeNull();
      }
    });

    it('a lista esvaziar tira o prazo do dono na recomposição seguinte', async () => {
      const state = onboardingState({ pending: ['com.acme.crm'], startedAt: NOW - 1000 });
      await run(state);
      state.onboarding = { t1: { pending: [], startedAt: NOW - 1000 } };
      expect(await run(state)).toBe(1);
      expect(state.members.t1.owner.planDeferredUntil).toBeNull();
    });

    it('plano sem negação não precisa de janela', async () => {
      const state = onboardingState({ pending: ['com.acme.crm'], startedAt: NOW - 1000 });
      state.plans = { starter: { name: 'Starter', deniedPermissions: [] } };
      await run(state);
      expect(state.members.t1.owner.planDeferredUntil).toBeUndefined();
    });
  });
});

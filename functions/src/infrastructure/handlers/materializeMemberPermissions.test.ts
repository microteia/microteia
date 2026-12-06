import { describe, expect, it, vi } from 'vitest';
import { memberWriteNeedsRebuild } from './materializeMemberPermissions';

vi.mock('../di/container', () => ({ getDI: () => ({}) }));
vi.mock('../organization/organizationSuspension', () => ({ isOrganizationGone: async () => false }));

const member = (extra: Record<string, unknown> = {}) => ({ userId: 'ana', roleIds: ['r1'], permissions: ['x.read'], ...extra });

describe('memberWriteNeedsRebuild (#121)', () => {
  it('a própria escrita de permissions não recalcula de novo', () => {
    expect(memberWriteNeedsRebuild(member(), member({ permissions: ['y.read'] }))).toBe(false);
  });

  it('o documento novo, ou ainda sem permissions, recalcula', () => {
    expect(memberWriteNeedsRebuild(null, member())).toBe(true);
    expect(memberWriteNeedsRebuild(member(), { userId: 'ana', roleIds: ['r1'] })).toBe(true);
  });

  it('os perfis mudaram: recalcula', () => {
    expect(memberWriteNeedsRebuild(member(), member({ roleIds: ['r2'] }))).toBe(true);
  });

  it('a reativação da conta, que só apaga a marca, recalcula', () => {
    const disabled = member({ accountDisabled: true, suspended: true, permissions: [] });
    expect(memberWriteNeedsRebuild(disabled, member({ suspended: true, permissions: [] }))).toBe(true);
  });

  it('a desativação também recalcula, e o caso de uso mantém a lista vazia', () => {
    expect(memberWriteNeedsRebuild(member(), member({ accountDisabled: true, suspended: true, permissions: [] }))).toBe(true);
  });

  it('o documento apagado não recalcula', () => {
    expect(memberWriteNeedsRebuild(member(), null)).toBe(false);
  });
});

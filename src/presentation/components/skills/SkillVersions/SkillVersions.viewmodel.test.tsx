// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SkillVersion } from '../../../../domain/schema/agent/agentSkillStore';
import type { SkillVersionsProps } from './SkillVersions.viewmodel';
import { useSkillVersionsViewModel } from './SkillVersions.viewmodel';

const io = vi.hoisted(() => ({ subscriptions: [] as string[], emit: null as ((versions: unknown[]) => void) | null, notified: [] as string[] }));
const stable = vi.hoisted(() => ({
  di: {
    agentSkillRepository: {
      subscribeToVersions: (_t: string, origin: string, _u: string, name: string, onUpdate: (versions: unknown[]) => void) => {
        io.subscriptions.push(`${origin}/${name}`);
        io.emit = onUpdate;
        return () => undefined;
      },
    },
  },
  t: (key: string, params?: Record<string, string>) => (params ? `${key} ${Object.values(params).join(' ')}` : key),
  label: (value: string) => value,
  format: { formatDateTime: (date: Date) => date.toISOString().slice(0, 10) },
  notify: (message: string) => { io.notified.push(message); },
}));
vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => stable.di }));
vi.mock('../../../../stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('../../../../stores/useNotification', () => ({ useNotification: () => ({ notify: stable.notify }) }));
vi.mock('../../../shared/i18n/useT', () => ({
  useT: () => stable.t, useLabel: () => stable.label, useLocaleFormat: () => stable.format,
}));

const files = (name: string, body: string) => ({ 'SKILL.md': `---\nname: "${name}"\ndescription: "x"\n---\n${body}` });
const version = (id: string, day: number, name: string, body: string, extra: Partial<SkillVersion> = {}): SkillVersion =>
  ({ id, savedAt: new Date(Date.UTC(2026, 11, day)), savedByName: 'Ana', files: files(name, body), requiredPermissions: [], ...extra });
const props = (extra: Partial<SkillVersionsProps> = {}): SkillVersionsProps => ({
  origin: 'organization', name: 'nova', current: { files: files('nova', 'b'), requiredPermissions: [] },
  canRestore: true, hasUnsavedChanges: false, onRestore: async () => true, ...extra,
});
const open = (given = props()) => {
  const hook = renderHook(() => useSkillVersionsViewModel(given));
  act(() => hook.result.current.toggleOpen());
  return hook;
};

beforeEach(() => { io.subscriptions = []; io.notified = []; });

describe('useSkillVersionsViewModel', () => {
  it('só lê as versões com a seção aberta, e marca como atual a de conteúdo igual', () => {
    const { result } = renderHook(() => useSkillVersionsViewModel(props()));
    expect(io.subscriptions).toEqual([]);
    act(() => result.current.toggleOpen());
    expect(io.subscriptions).toEqual(['organization/nova']);
    act(() => io.emit?.([version('2', 2, 'nova', 'b'), version('1', 1, 'antiga', 'a')]));
    expect(result.current.versions.map((one) => [one.id, one.isCurrent, one.author])).toEqual([
      ['2', true, 'skills.versions.by Ana'], ['1', false, 'skills.versions.by Ana'],
    ]);
  });

  it('a gravação que o servidor ainda não versionou não marca a versão anterior como atual', () => {
    const { result } = open();
    act(() => io.emit?.([version('1', 1, 'nova', 'a')]));
    expect(result.current.versions[0].isCurrent).toBe(false);
  });

  it('restaurar e comparar mantêm o nome de agora: a versão pode ser de antes de uma troca de nome', async () => {
    const onRestore = vi.fn(async () => true);
    const { result } = open(props({ onRestore }));
    act(() => io.emit?.([version('1', 1, 'antiga', 'b', { requiredPermissions: ['x.read'] }), version('0', 0, 'antiga', 'a')]));

    act(() => result.current.toggleCompare('1'));
    expect(result.current.comparing).toMatchObject({ files: [], permissionsChanged: true, selected: null });
    act(() => result.current.toggleCompare('0'));
    expect(result.current.comparing).toMatchObject({
      permissionsChanged: false, selected: 'SKILL.md', before: files('nova', 'a')['SKILL.md'], after: files('nova', 'b')['SKILL.md'],
    });

    await act(async () => result.current.restore('0'));
    expect(onRestore).toHaveBeenCalledWith({ files: files('nova', 'a'), requiredPermissions: [] });
    expect(io.notified).toHaveLength(1);
    expect(result.current.comparing).toBeNull();
  });

  it('a restauração que falhou não é anunciada', async () => {
    const { result } = open(props({ onRestore: async () => false }));
    act(() => io.emit?.([version('0', 1, 'nova', 'a')]));
    await act(async () => result.current.restore('0'));
    expect(io.notified).toEqual([]);
  });
});

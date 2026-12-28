import { beforeEach, describe, expect, it } from 'vitest';
import type { SkillContent } from '../schema/agent/agentSkillStore';
import type { SkillSnapshot, SkillVersionStore, StoredSkillKind } from './agentSkillVersions';
import { versionSkillOnWrite } from './agentSkillVersions';

/** `skill -> revisão -> texto do SKILL.md`. */
let versions: Record<string, Record<string, string>>;
let living: Set<string>;
let heir: string | null;
let authors: string[];

const store: SkillVersionStore = {
  contentUpTo: async (id, revision) => {
    const found = Object.keys(versions[id] ?? {}).filter((one) => one <= revision).sort().pop();
    return found ? content(versions[id][found]) : null;
  },
  save: async (id, revision, { files }, savedBy, { whileStored }) => {
    if (whileStored && !living.has(id)) return;
    if (versions[id]?.[revision] !== undefined) return;
    versions[id] = { ...versions[id], [revision]: files['SKILL.md'] };
    authors.push(savedBy);
  },
  renamedTo: async () => heir,
  move: async (from, to) => {
    versions[to] = { ...versions[to], ...versions[from] };
    delete versions[from];
  },
  removeAll: async (id) => { delete versions[id]; },
};

const content = (text: string): SkillContent => ({ files: { 'SKILL.md': text }, requiredPermissions: [] });
const at = (revision: string, text: string, extra: Record<string, unknown> = {}): SkillSnapshot =>
  ({ revision, data: { name: 's', updatedBy: 'ana', active: false, ...content(text), ...extra } });
const write = (before: SkillSnapshot | null, after: SkillSnapshot | null, kind: StoredSkillKind = 'organization', skillId = 's') =>
  versionSkillOnWrite({ kind, skillId, before, after, time: new Date(0) }, store);

beforeEach(() => { versions = {}; living = new Set(['s', 'novo']); heir = null; authors = []; });

describe('versionSkillOnWrite', () => {
  it('cada mudança de conteúdo vira uma versão; ligar, desligar e salvar igual, não', async () => {
    await write(null, at('1', 'a'));
    await write(at('1', 'a'), at('2', 'a', { active: true }));
    await write(at('2', 'a', { active: true }), at('3', 'b', { updatedBy: 'bia' }));
    expect(versions).toEqual({ s: { 1: 'a', 3: 'b' } });
    expect(authors).toEqual(['ana', 'bia']);
  });

  it('mudar quem recebe também é mudar a skill; a ordem das permissões, não', async () => {
    await write(at('1', 'a', { requiredPermissions: ['x', 'y'] }), at('2', 'a', { requiredPermissions: ['y', 'x'] }));
    expect(versions).toEqual({});
    await write(at('2', 'a', { requiredPermissions: ['x', 'y'] }), at('3', 'a', { requiredPermissions: ['x'] }));
    expect(Object.keys(versions.s)).toEqual(['2', '3']);
  });

  it('a primeira mudança de uma skill anterior ao versionamento guarda também o texto de antes', async () => {
    await write(at('5', 'antigo'), at('6', 'novo'));
    expect(versions.s).toEqual({ 5: 'antigo', 6: 'novo' });
  });

  it('entrega repetida ou fora de ordem chega ao mesmo histórico', async () => {
    const events = [
      () => write(null, at('1', 'a')),
      () => write(at('1', 'a'), at('2', 'b')),
      () => write(at('2', 'b'), at('3', 'c')),
    ];
    for (const index of [2, 0, 1, 2, 1]) await events[index]();
    expect(versions.s).toEqual({ 1: 'a', 2: 'b', 3: 'c' });
  });

  it('a troca de nome leva o histórico, qualquer que seja a ordem das duas entregas', async () => {
    for (const createdFirst of [true, false]) {
      versions = { s: { 1: 'a' } };
      heir = 'novo';
      const created = () => write(null, at('3', 'b2'), 'personal', 'novo');
      const deleted = () => write(at('2', 'b'), null, 'personal');
      for (const step of createdFirst ? [created, deleted] : [deleted, created]) await step();
      expect(versions).toEqual({ novo: { 1: 'a', 2: 'b', 3: 'b2' } });
    }
  });

  it('excluir a da organização conserva o que ela dizia; a pessoal leva as versões junto', async () => {
    await write(at('4', 'sem versão ainda'), null);
    expect(versions).toEqual({ s: { 4: 'sem versão ainda' } });
    versions = { s: { 1: 'a' } };
    living.delete('s');
    await write(at('1', 'a'), null, 'personal');
    await write(at('1', 'a'), at('2', 'b'), 'personal');
    expect(versions).toEqual({});
  });
});

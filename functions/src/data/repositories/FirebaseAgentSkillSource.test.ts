import type { Firestore } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import { FirebaseAgentSkillSource } from './FirebaseAgentSkillSource';

const skill = (name: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  name, active: true, files: { 'SKILL.md': `---\nname: ${name}\ndescription: "x"\n---\n` }, ...extra,
});

let documents: Record<string, Record<string, unknown>[]>;
let settings: Record<string, unknown> | undefined;
let reads: string[];
let failing = false;

const db = {
  collection: () => ({
    doc: (tenantId: string) => ({
      collection: (name: string) => ({
        doc: () => ({ get: async () => ({ data: () => settings }) }),
        where: (field: string, _op: string, value: unknown) => ({
          get: async () => {
            reads.push(`${tenantId}/${name}`);
            if (failing) throw new Error('unavailable');
            return { docs: (documents[name] ?? []).filter((one) => one[field] === value).map((one) => ({ data: () => one })) };
          },
        }),
      }),
    }),
  }),
} as unknown as Firestore;

beforeEach(() => { documents = {}; settings = undefined; reads = []; failing = false; });

describe('FirebaseAgentSkillSource', () => {
  it('serve as ligadas e bem formadas da organização, e o que ela desligou', async () => {
    documents.agentSkills = [skill('b'), skill('a'), skill('off', { active: false }), skill('nome', { name: 'outro' })];
    settings = { disabled: ['com.acme/x', 3] };
    const found = await new FirebaseAgentSkillSource(db).organization('t1');
    expect(found.skills.map((one) => one.name)).toEqual(['a', 'b']);
    expect([...found.disabledExtensionSkills]).toEqual(['com.acme/x']);
  });

  it('as pessoais são só as da pessoa, e o cache não mistura quem pergunta', async () => {
    documents.personalAgentSkills = [
      skill('da-ana', { ownerId: 'ana' }), skill('da-bia', { ownerId: 'bia' }), skill('guardada', { ownerId: 'ana', active: false }),
    ];
    const source = new FirebaseAgentSkillSource(db);
    expect((await source.personal('t1', 'ana')).map((one) => one.name)).toEqual(['da-ana']);
    expect((await source.personal('t1', 'bia')).map((one) => one.name)).toEqual(['da-bia']);
  });

  it('relê depois de um minuto, e uma falha não fica guardada', async () => {
    let now = 0;
    const source = new FirebaseAgentSkillSource(db, () => now);
    failing = true;
    await expect(source.organization('t1')).rejects.toThrow('unavailable');
    failing = false;
    await source.organization('t1');
    await source.organization('t1');
    expect(reads).toHaveLength(2);
    now = 60_000;
    await source.organization('t1');
    expect(reads).toHaveLength(3);
  });
});

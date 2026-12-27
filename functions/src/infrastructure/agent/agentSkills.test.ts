import { describe, expect, it, vi } from 'vitest';
import type { OwnedSkill } from './agentSkills';
import { SKILL_INSTRUCTIONS_MAX_LENGTH, getSkillForAgent, skillInstructions } from './agentSkills';

vi.mock('../di/container', () => ({ getDI: () => ({}) }));

const skill = (name: string, owner = 'com.acme.one'): OwnedSkill =>
  ({ owner, skill: { name, files: { 'SKILL.md': `---\nname: ${name}\ndescription: "x"\n---\n` } } });
const listed = (text: string | undefined): string[] =>
  (text ?? '').split('Skills: ')[1].replace(/, and others.*$/, '').replace(/\.$/, '').split(', ');

describe('skillInstructions', () => {
  it('sem skill, sem texto', () => {
    expect(skillInstructions([])).toBeUndefined();
  });

  it('o nome repetido sai na forma que get_skill aceita', () => {
    const skills = [skill('triage'), skill('triage', 'com.acme.two'), skill('billing')];
    const names = listed(skillInstructions(skills));
    expect(names).toEqual(['billing', 'com.acme.one/triage', 'com.acme.two/triage']);
    for (const name of names) expect(getSkillForAgent(skills, { name }, { locale: 'en', messages: {} }).ok).toBe(true);
  });

  it('passado o limite, para num nome inteiro e diz que há mais', () => {
    const names = Array.from({ length: 200 }, (_, index) => `routine-number-${String(index).padStart(3, '0')}`);
    const text = skillInstructions(names.map((name) => skill(name))) ?? '';
    expect(text.length).toBeLessThanOrEqual(SKILL_INSTRUCTIONS_MAX_LENGTH);
    expect(text).toMatch(/and others \(call get_skill without a name to list them all\)\.$/);
    expect(names).toEqual(expect.arrayContaining(listed(text)));
  });

  it('nunca passa do limite, qualquer que seja a quantidade', () => {
    for (let count = 1; count < 80; count += 1) {
      const text = skillInstructions(Array.from({ length: count }, (_, index) => skill(`routine-${index}`))) ?? '';
      expect(text.length).toBeLessThanOrEqual(SKILL_INSTRUCTIONS_MAX_LENGTH);
      expect(text.includes('and others') ? listed(text).length < count : listed(text).length === count).toBe(true);
    }
  });
});

describe('um arquivo longo em partes', () => {
  const read = (text: string, input: Record<string, unknown>, max?: number) => {
    const outcome = getSkillForAgent([{ owner: 'o', skill: { name: 'x', files: { 'SKILL.md': text } } }], { name: 'x', ...input }, { locale: 'en', messages: {} }, max);
    return (outcome as unknown as { value: { content: string; nextOffset?: number } }).value;
  };

  it('juntas, as partes são o arquivo; cada uma cabe no limite medido em JSON', () => {
    const text = `${'"linha"\n'.repeat(400)}${'😀'.repeat(300)}fim`;
    let joined = '';
    let offset: number | undefined = 0;
    let parts = 0;
    while (offset !== undefined) {
      const part: { content: string; nextOffset?: number } = read(text, { offset }, 501);
      expect(JSON.stringify(part.content).length).toBeLessThanOrEqual(503);
      expect(part.content).not.toMatch(/[\uD800-\uDFFF]/u);
      joined += part.content;
      offset = part.nextOffset;
      parts += 1;
    }
    expect(joined).toBe(text);
    expect(parts).toBeGreaterThan(5);
  });

  it('o cliente do MCP recebe o arquivo inteiro, e um offset além do fim devolve vazio', () => {
    expect(read('a'.repeat(100_000), {})).toMatchObject({ content: 'a'.repeat(100_000) });
    expect(read('abc', { offset: 99 }, 501)).toMatchObject({ content: '' });
  });
});

import { describe, expect, it } from 'vitest';
import { mobileCreateIssues } from './mobileCreateIssues';
import type { MobileCreateFieldInfo } from './mobileCreateIssues';

const fields: MobileCreateFieldInfo[] = [
  { key: 'title', required: true },
  { key: 'dueDate', required: true, defaultValue: 'today' },
  { key: 'code', required: true, autoValue: { kind: 'sequence', pattern: '{seq}' } },
  { key: 'total', required: true, logic: { compute: 'a + b' } },
  { key: 'notes' },
];
const messages = (create: unknown) => mobileCreateIssues({ enabled: true, create }, fields)
  .map((one) => `${one.message.split('/').pop()} ${one.messageParams.field}`);

describe('mobileCreateIssues', () => {
  it('o formulário inteiro e a lista que traz o obrigatório passam', () => {
    expect(messages(true)).toEqual([]);
    expect(messages({ fields: ['title'] })).toEqual([]);
    expect(messages({ fields: ['notes', 'title'] })).toEqual([]);
  });

  it('recusa o campo que a tela não tem', () => {
    expect(messages({ fields: ['title', 'ghost'] })).toEqual(['mobile.issue.create-field ghost']);
  });

  it('recusa deixar de fora o obrigatório que ninguém preenche, e só ele', () => {
    expect(messages({ fields: ['notes'] })).toEqual(['mobile.issue.create-required title']);
  });

  it('não confere a tela sem campos próprios nem a declaração malformada, que já é recusada pela forma', () => {
    expect(mobileCreateIssues({ create: { fields: ['x'] } }, [])).toEqual([]);
    expect(mobileCreateIssues({ create: 'yes' }, fields)).toEqual([]);
    expect(mobileCreateIssues(null, fields)).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  EMPTY_MEMBER_VISIBILITY_FORM,
  fromMemberVisibilityForm,
  memberVisibilityFormIssue,
  toMemberVisibilityForm,
  type MemberVisibilityFormState,
} from './screenMemberVisibilityForm';

const named = (over: Partial<MemberVisibilityFormState> = {}): MemberVisibilityFormState =>
  ({ ...EMPTY_MEMBER_VISIBILITY_FORM, enabled: true, ...over });

describe('a aba "Visibilidade dos registros" do Form Design', () => {
  it('lê a declaração gravada, e a ausente como desligada', () => {
    expect(toMemberVisibilityForm(null)).toEqual(EMPTY_MEMBER_VISIBILITY_FORM);
    expect(toMemberVisibilityForm({ userFields: ['emissor'], bypassPermission: 'x.supervise' }))
      .toEqual(named({ userFields: ['emissor'], bypassPermission: 'x.supervise' }));
  });

  it('grava `null` ao desligar, e omite a supervisão quando é a derivada', () => {
    expect(fromMemberVisibilityForm(named({ enabled: false, userFields: ['emissor'] }))).toBeNull();
    expect(fromMemberVisibilityForm(named({ userFields: ['emissor'] }))).toEqual({ userFields: ['emissor'] });
  });

  it('recusa ligar sem campo, e com mais campos do que a regra lê', () => {
    expect(memberVisibilityFormIssue(named())).toBe('fields-required');
    expect(memberVisibilityFormIssue(named({ userFields: ['a', 'b', 'c', 'd', 'e'] }))).toBe('fields-too-many');
    expect(memberVisibilityFormIssue(named({ enabled: false }))).toBeNull();
  });
});

describe('a herança na aba (#73)', () => {
  it('lê a herança gravada — pelo pai ou por um campo —, mesmo com a raiz resolvida ao lado', () => {
    expect(toMemberVisibilityForm({ inheritFrom: 'parent', rootField: 'lote', rootCollection: 'empresas', viaCollection: 'lotes' }))
      .toEqual(named({ mode: 'inherit', inheritSource: 'parent' }));
    expect(toMemberVisibilityForm({ userFields: [], inheritFrom: { field: 'cliente' } }))
      .toEqual(named({ mode: 'inherit', inheritSource: 'cliente' }));
  });

  it('grava a herança DECLARADA, sem campos nem supervisão', () => {
    expect(fromMemberVisibilityForm(named({ mode: 'inherit', inheritSource: 'parent', userFields: ['x'], bypassPermission: 'y' })))
      .toEqual({ userFields: [], inheritFrom: 'parent' });
    expect(fromMemberVisibilityForm(named({ mode: 'inherit', inheritSource: 'cliente' })))
      .toEqual({ userFields: [], inheritFrom: { field: 'cliente' } });
  });

  it('recusa herdar sem escolher de onde', () => {
    expect(memberVisibilityFormIssue(named({ mode: 'inherit' }))).toBe('source-required');
    expect(memberVisibilityFormIssue(named({ mode: 'inherit', inheritSource: 'parent' }))).toBeNull();
  });
});

describe('o container de trabalho na aba (#74)', () => {
  it('lê e grava a marca de container, só no modo que nomeia', () => {
    expect(toMemberVisibilityForm({ userFields: ['emissor'], container: true }).container).toBe(true);
    expect(fromMemberVisibilityForm(named({ userFields: ['emissor'], container: true }))).toEqual({ userFields: ['emissor'], container: true });
    expect(fromMemberVisibilityForm(named({ mode: 'inherit', inheritSource: 'parent', container: true }))).toEqual({ userFields: [], inheritFrom: 'parent' });
  });
});

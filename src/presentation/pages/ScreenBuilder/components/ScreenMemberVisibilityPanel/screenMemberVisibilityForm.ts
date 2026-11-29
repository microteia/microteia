import type { MemberVisibilitySpec } from '../../../../../domain/schema/memberVisibility';
import { MEMBER_VISIBILITY_MAX_FIELDS } from '../../../../../domain/schema/memberVisibility';

/**
 * Como a tela decide quem lê cada registro: quem o registro NOMEIA (`userFields`), ou quem vê o registro
 * de origem — a herança (`inheritFrom`, #66/#73).
 */
export type MemberVisibilityFormMode = 'named' | 'inherit';

/** De onde a tela herda, na aba: `'parent'` é o pai declarado; o resto é a chave de um campo de referência. */
export const INHERIT_FROM_PARENT = 'parent';

/** O que a aba "Visibilidade dos registros" do Form Design edita — `memberVisibility`, em controles. */
export interface MemberVisibilityFormState {
  enabled: boolean;
  mode: MemberVisibilityFormMode;
  userFields: string[];
  /** Vazio = a supervisão derivada, `<coleção>.read-all`. */
  bypassPermission: string;
  /** Vazio = nenhuma fonte escolhida ainda. */
  inheritSource: string;
  /** A tela é o container de trabalho do escritório (#74) — só no modo que nomeia. */
  container: boolean;
}

export const EMPTY_MEMBER_VISIBILITY_FORM: MemberVisibilityFormState = {
  enabled: false,
  mode: 'named',
  userFields: [],
  bypassPermission: '',
  inheritSource: '',
  container: false,
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const inheritSourceOf = (inheritFrom: unknown): string => {
  if (inheritFrom === INHERIT_FROM_PARENT) return INHERIT_FROM_PARENT;
  return isPlainObject(inheritFrom) && typeof inheritFrom.field === 'string' ? inheritFrom.field : '';
};

/** A declaração gravada, como a aba a mostra. */
export const toMemberVisibilityForm = (stored: unknown): MemberVisibilityFormState => {
  if (!isPlainObject(stored)) return EMPTY_MEMBER_VISIBILITY_FORM;
  if (stored.inheritFrom !== undefined) {
    return { ...EMPTY_MEMBER_VISIBILITY_FORM, enabled: true, mode: 'inherit', inheritSource: inheritSourceOf(stored.inheritFrom) };
  }
  return {
    ...EMPTY_MEMBER_VISIBILITY_FORM,
    enabled: true,
    userFields: Array.isArray(stored.userFields)
      ? stored.userFields.filter((field): field is string => typeof field === 'string')
      : [],
    bypassPermission: typeof stored.bypassPermission === 'string' ? stored.bypassPermission : '',
    container: stored.container === true,
  };
};

/**
 * O que gravar: `null` desliga — e apaga, porque a gravação da tela é um `updateDoc`. A herança sai
 * DECLARADA; quem chama resolve o salto imediato (`resolveVisibilityRoot`), e o servidor, a cadeia.
 */
export const fromMemberVisibilityForm = (form: MemberVisibilityFormState): MemberVisibilitySpec | null => {
  if (!form.enabled) return null;
  if (form.mode === 'inherit') {
    return {
      userFields: [],
      inheritFrom: form.inheritSource === INHERIT_FROM_PARENT ? 'parent' : { field: form.inheritSource },
    };
  }
  return {
    userFields: [...form.userFields],
    ...(form.bypassPermission ? { bypassPermission: form.bypassPermission } : {}),
    ...(form.container ? { container: true } : {}),
  };
};

export type MemberVisibilityFormIssue = 'fields-required' | 'fields-too-many' | 'source-required';

/**
 * O defeito que impede gravar, ou `null`. A aba só oferece campos de referência a membro e fontes de
 * herança válidas, então das recusas do `check` sobram as que a pessoa consegue cometer: nenhum campo,
 * campos demais, ou herdar sem escolher de onde.
 */
export const memberVisibilityFormIssue = (form: MemberVisibilityFormState): MemberVisibilityFormIssue | null => {
  if (!form.enabled) return null;
  if (form.mode === 'inherit') return form.inheritSource === '' ? 'source-required' : null;
  if (form.userFields.length === 0) return 'fields-required';
  if (form.userFields.length > MEMBER_VISIBILITY_MAX_FIELDS) return 'fields-too-many';
  return null;
};

import type { ParentRecordLockSpec, RecordLockSpec, RecordLockValue } from '../../../../../domain/schema/recordLock';

/** O que a aba "Trava por estado" do Form Design edita — `lock`, desmontado em controles. */
export interface RecordLockFormState {
  enabled: boolean;
  /** Segue a trava do registro-pai (`fromParent`) em vez de travar pelo estado próprio. */
  fromParent: boolean;
  field: string;
  /** Os estados como texto, que é o que o controle devolve; viram o tipo do campo só ao gravar. */
  values: string[];
  writableFields: string[];
  locksDelete: boolean;
  hidesClone: boolean;
  unlockedBy: string[];
  restrictsEntry: boolean;
  enteredBy: string[];
  message: string;
}

export const EMPTY_RECORD_LOCK_FORM: RecordLockFormState = {
  enabled: false,
  fromParent: false,
  field: '',
  values: [],
  writableFields: [],
  locksDelete: false,
  hidesClone: false,
  unlockedBy: [],
  restrictsEntry: false,
  enteredBy: [],
  message: '',
};

export type RecordLockFormIssue = 'field' | 'values' | 'number' | 'entered-by' | 'parent';

/** Como o campo do estado guarda o valor — é o que a regra compara com `in`, sem conversão. */
export type RecordLockValueKind = 'text' | 'number' | 'boolean';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];

/** A declaração gravada, como a aba a mostra. */
export const toRecordLockForm = (stored: unknown): RecordLockFormState => {
  if (!isPlainObject(stored)) return EMPTY_RECORD_LOCK_FORM;
  return {
    enabled: true,
    fromParent: stored.fromParent === true,
    field: typeof stored.field === 'string' ? stored.field : '',
    values: Array.isArray(stored.in) ? stored.in.map((value) => String(value)) : [],
    writableFields: strings(stored.fields),
    locksDelete: stored.delete === true,
    hidesClone: stored.clone === false,
    unlockedBy: strings(stored.unlockedBy),
    restrictsEntry: stored.enteredBy !== undefined && stored.enteredBy !== null,
    enteredBy: strings(stored.enteredBy),
    message: typeof stored.message === 'string' ? stored.message : '',
  };
};

const valueOf = (text: string, kind: RecordLockValueKind): RecordLockValue =>
  kind === 'boolean' ? text === 'true' : kind === 'number' ? Number(text) : text;

/** O que gravar: `null` desliga — e apaga, porque a gravação da tela é um `updateDoc`. */
export const fromRecordLockForm = (
  form: RecordLockFormState,
  kind: RecordLockValueKind,
): RecordLockSpec | ParentRecordLockSpec | null => {
  if (!form.enabled) return null;
  const message = form.message.trim();
  // A trava do pai não convive com as chaves do estado próprio: o `check` recusa a mistura.
  if (form.fromParent) {
    return {
      fromParent: true,
      ...(form.writableFields.length > 0 ? { fields: form.writableFields } : {}),
      ...(message ? { message } : {}),
    };
  }
  return {
    field: form.field,
    in: form.values.map((text) => valueOf(text.trim(), kind)),
    ...(form.writableFields.length > 0 ? { fields: form.writableFields } : {}),
    ...(form.locksDelete ? { delete: true } : {}),
    ...(form.hidesClone ? { clone: false } : {}),
    ...(form.unlockedBy.length > 0 ? { unlockedBy: form.unlockedBy } : {}),
    ...(form.restrictsEntry ? { enteredBy: form.enteredBy } : {}),
    ...(message ? { message } : {}),
  };
};

/**
 * O defeito que impede gravar, ou `null`. É o portão do `check` do pacote dito em controles: sem campo
 * ou sem estado, a regra travaria TODO registro da tela, e a entrada restrita a ninguém só o servidor
 * atravessaria.
 */
export const recordLockFormIssue = (
  form: RecordLockFormState,
  kind: RecordLockValueKind,
  hasParent: boolean,
): RecordLockFormIssue | null => {
  if (!form.enabled) return null;
  // Sem `parentEntity`/`parentFieldKey`, a regra não acha pai nenhum, e a trava nunca travaria.
  if (form.fromParent) return hasParent ? null : 'parent';
  if (!form.field) return 'field';
  const values = form.values.map((text) => text.trim()).filter((text) => text !== '');
  if (values.length === 0 || values.length !== form.values.length) return 'values';
  if (kind === 'number' && values.some((text) => !Number.isFinite(Number(text)))) return 'number';
  if (form.restrictsEntry && form.enteredBy.length === 0) return 'entered-by';
  return null;
};

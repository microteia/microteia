import type { CustomFieldValue, FieldDefinition } from '../../../domain/entities';
import type { WorkflowParameter } from '../../../domain/entities/Workflow';
import { isEmptyFieldValue, readValueByPath } from '../../../domain/services/customFieldValues';

/** Um valor que a chamada grava ou envia, com o campo que o descreve — `null` quando nenhum descreve. */
export interface ApprovalEntry {
  key: string;
  field: FieldDefinition | null;
  value: unknown;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * O que a chamada grava, campo a campo. Um objeto cujos campos a tela declara (`address.city`) vira uma
 * linha por campo; o que tela nenhuma declara entra pela chave. NADA é omitido: a pessoa aprova a chamada
 * inteira, e uma linha a menos é uma gravação que ela não viu.
 *
 * Na ordem da tela, com o que ela não declara no fim: o Firestore não guarda a ordem das chaves de um mapa.
 */
export const writtenEntries = (data: Record<string, unknown>, fields: readonly FieldDefinition[]): ApprovalEntry[] => {
  const byKey = new Map(fields.map((field) => [field.key, field]));
  const entriesOf = (values: Record<string, unknown>, prefix: string): ApprovalEntry[] =>
    Object.entries(values).flatMap(([name, value]): ApprovalEntry[] => {
      const key = `${prefix}${name}`;
      const field = byKey.get(key) ?? null;
      const nested = !field && isPlainObject(value) && Object.keys(value).length > 0
        && fields.some((candidate) => candidate.key.startsWith(`${key}.`));
      return nested ? entriesOf(value as Record<string, unknown>, `${key}.`) : [{ key, field, value }];
    });
  const position = new Map(fields.map((field, index) => [field.key, index]));
  const positionOf = ({ key }: ApprovalEntry): number => position.get(key) ?? fields.length;
  return entriesOf(data, '').sort((a, b) => positionOf(a) - positionOf(b));
};

const rawText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

const hasObject = (value: unknown): boolean =>
  (Array.isArray(value) ? value.some(hasObject) : typeof value === 'object' && value !== null);

/** O que `displayValue` devolve quando não sabe mostrar o valor. */
const UNKNOWN = '—';

/**
 * O valor como a tela o mostra. Onde ela mostraria um traço — o registro apontado que ainda não chegou, o
 * número que veio como texto —, aqui vai o valor cru: num pedido de aprovação, "não sei mostrar" não pode
 * parecer "vazio".
 */
export const entryText = (
  { field, value }: ApprovalEntry,
  displayValue: (values: object, field: FieldDefinition) => string,
  emptyText: string,
): string => {
  if (isEmptyFieldValue(value)) return emptyText;
  if (!field || hasObject(value)) return rawText(value);
  // "Sim"/"não" só do que É sim ou não: o texto "true" apareceria como "não".
  if (field.type === 'checkbox' && typeof value !== 'boolean') return rawText(value);
  const shown = (one: unknown, multi: boolean | undefined): string => {
    const text = displayValue({ value: one }, { ...field, key: 'value', multi });
    return text === UNKNOWN ? rawText(one) : text;
  };
  // Um a um: a lista de referências esconde a que não resolveu, e esconderia o registro junto.
  if (field.type === 'reference' && Array.isArray(value)) return value.map((one) => shown(one, false)).join(', ');
  return shown(value, field.multi);
};

/** Como cada tipo de parâmetro de automação é mostrado; o que não está aqui aparece cru. */
export const parameterField = (parameter: WorkflowParameter): FieldDefinition | null => {
  const base = { key: parameter.key, label: parameter.label, required: false, order: 0, multi: parameter.list, origin: 'design' as const };
  if (parameter.options?.length) {
    return { ...base, type: 'select', options: parameter.options.map(({ value, label }) => ({ key: value, label })) };
  }
  switch (parameter.type) {
    case 'EntityReference':
      return parameter.entityType ? { ...base, type: 'reference', refEntity: parameter.entityType } : null;
    case 'lookup':
      return parameter.lookupCollection ? { ...base, type: 'select', lookupCollection: parameter.lookupCollection } : null;
    case 'Boolean':
      return { ...base, type: 'checkbox' };
    case 'Date':
      return { ...base, type: 'date' };
    default:
      return { ...base, type: 'text' };
  }
};

/** Os valores pelos caminhos declarados — a forma em que se procuram os registros apontados. */
export const referencedValues = (
  source: object | null,
  entries: readonly ApprovalEntry[],
): Record<string, unknown> =>
  Object.fromEntries(entries.map(({ key, value }) => [key, source ? readValueByPath(source, key) as CustomFieldValue : value]));

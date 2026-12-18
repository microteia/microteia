// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/ui/mobileCreateIssues.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import { isSequenceField } from '../recordSequence';
import type { MobileScreenIssue } from './mobileScreen';

/** O que a conferência precisa saber de cada campo da tela. */
export interface MobileCreateFieldInfo {
  key: string;
  required?: boolean;
  defaultValue?: unknown;
  autoValue?: unknown;
  logic?: { compute?: string | null; derive?: string | null } | null;
  aggregation?: unknown;
}

const isSet = (value: unknown): boolean => value !== undefined && value !== null && value !== '';

/**
 * O campo que a pessoa teria de preencher: obrigatório e sem nada que o preencha sozinho. Deixado fora
 * do formulário do celular, ele recusaria TODA gravação lá com um erro sobre algo que não está na tela.
 */
const demandsInput = (field: MobileCreateFieldInfo): boolean =>
  field.required === true
  && !isSet(field.defaultValue)
  && !isSet(field.autoValue)
  && !isSequenceField(field)
  && !isSet(field.logic?.compute)
  && !isSet(field.logic?.derive)
  && !isSet(field.aggregation);

/**
 * `mobile.create.fields` contra os campos da tela (#165). A forma da declaração é de `mobileScreenIssues`;
 * aqui é o que só se confere sabendo quais campos existem. Tela sem campos próprios (a visão sobre outra
 * coleção) não é conferida: os campos dela são os da coleção alvo.
 */
export const mobileCreateIssues = (
  raw: unknown,
  fields: readonly MobileCreateFieldInfo[],
  where = 'mobile',
): MobileScreenIssue[] => {
  if (typeof raw !== 'object' || raw === null || fields.length === 0) return [];
  const create = (raw as { create?: unknown }).create;
  if (typeof create !== 'object' || create === null || !Array.isArray((create as { fields?: unknown }).fields)) return [];
  const listed = (create as { fields: unknown[] }).fields.filter((key): key is string => typeof key === 'string');
  const known = new Set(fields.map((field) => field.key));
  const chosen = new Set(listed);
  return [
    ...listed.flatMap((key, index) => (known.has(key)
      ? []
      : [{ message: '@core.records/mobile.issue.create-field', messageParams: { where: `${where}.create.fields[${index}]`, field: key } }])),
    ...fields
      .filter((field) => demandsInput(field) && !chosen.has(field.key))
      .map((field) => ({ message: '@core.records/mobile.issue.create-required', messageParams: { where: `${where}.create.fields`, field: field.key } })),
  ];
};

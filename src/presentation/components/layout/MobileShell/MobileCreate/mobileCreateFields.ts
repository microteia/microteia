import type { FieldDefinition } from '../../../../../domain/entities';
import { fieldShownIn, hideFieldInForm } from '../../../../../domain/schema/fieldVisibility';
import type { MobileCreate } from '../../../../../domain/schema/ui/mobileScreen';

/** Depois dos campos da lista, mantendo entre eles a ordem do formulário. */
const AFTER_LISTED = 1_000_000;

/**
 * Os campos do formulário do celular (#165). Com lista, só ela é desenhada, na ordem dela e sem as seções
 * do computador, que intercalariam títulos entre três campos. O resto fica no formulário sem ser desenhado
 * — continua valendo para regra, `optionsFilter` e cálculo, como o vínculo com o pai.
 *
 * O campo de fora que FALHOU aparece, com o erro: `check` garante o obrigatório sem valor padrão, mas uma
 * regra pode exigir um campo só em certas condições, e a recusa falaria de algo que não está na tela. O
 * que a própria declaração esconde (`hiddenInForm`, o vínculo, o container) continua escondido.
 */
export const mobileCreateFields = (
  fields: readonly FieldDefinition[],
  create: MobileCreate,
  errors: Readonly<Record<string, string>>,
): FieldDefinition[] => {
  const listed = create.fields;
  if (!listed) return [...fields];
  const position = new Map(listed.map((key, index) => [key, index]));
  return fields.map((field) => {
    if (!fieldShownIn(field, 'form')) return field;
    const index = position.get(field.key);
    if (index !== undefined) return { ...field, order: index, section: null };
    if (errors[field.key]) return { ...field, order: AFTER_LISTED + field.order, section: null };
    return hideFieldInForm(field);
  });
};

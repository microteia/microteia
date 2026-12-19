import { useMemo, useState } from 'react';
import { useRecordListViewModel } from '../../../../shared/entityScreen/useRecordListViewModel';
import { useCardTemplateResolvers } from '../../../../shared/entityScreen/useCardTemplateResolvers';
import type { CardTemplateResolvers } from '../../../../shared/entityScreen/resolveCardTemplate';
import { useResolvedFields } from '../../../../shared/useEntityFormFields';
import {
  MOBILE_CARD_DESIGNER_VOCABULARY,
  mobileDetailDesignerVocabulary,
} from '../../../../shared/templateDesigner/mobileDesignerVocabulary';
import type { TemplateVocabulary } from '../../../../shared/templateDesigner/templateVocabulary';
import { buildInitialFormValues } from '../../../../../domain/services/customFieldValues';
import { DEFAULT_MOBILE_CARD_BODY, readMobileCard, readMobileDetail } from '../../../../../domain/schema/ui/mobileTemplate';
import type { MobileDetailNode } from '../../../../../domain/schema/ui/mobileTemplate';
import type { CardNode } from '../../../../../domain/schema/ui/cardTemplate';
import type { CardTemplateIssue } from '../../../../../domain/schema/ui/cardTemplateIssues';
import type { CustomFieldValue, EntityRecord, FieldDefinition } from '../../../../../domain/entities';
import type { SearchSelectOption } from '../../../../components/ui/SearchSelect';
import type { TemplateDesignerField } from '../../../../components/ui/TemplateDesigner';

export interface MobileDrawingField extends TemplateDesignerField {
  section: string | null;
  /** O formulário não o mostra, e por isso a leitura do celular também não. */
  hidden: boolean;
}

export interface ScreenMobileDrawingEditorProps {
  surface: 'card' | 'detail';
  screenKey: string;
  source: string;
  fields: readonly MobileDrawingField[];
  issues: readonly CardTemplateIssue[];
  onSourceChange: (source: string) => void;
}

export interface ScreenMobileDrawingEditorViewModel {
  vocabulary: TemplateVocabulary;
  defaultSource: string;
  designFields: readonly MobileDrawingField[];
  record: EntityRecord | null;
  recordId: string;
  recordTitle: string;
  recordOptions: SearchSelectOption[];
  setRecordId: (id: string) => void;
  screenIcon: string;
  cardBody: readonly CardNode[];
  cardAccent: string | undefined;
  cardResolvers: CardTemplateResolvers;
  detailBody: readonly MobileDetailNode[] | null;
  collection: string;
  recordFields: FieldDefinition[];
  recordValues: Record<string, CustomFieldValue>;
  isHiddenWhen: (expression: string | undefined) => boolean;
  ignoreOpen: () => void;
}

const noop = (): void => undefined;
const NO_FIELDS: FieldDefinition[] = [];

/** Registros oferecidos na escolha da pré-visualização — é uma amostra, não a lista. */
const PREVIEW_RECORD_LIMIT = 50;

/** O texto que ainda não parseia é o estado normal de quem escreve: a pré-visualização fica no padrão. */
const parsed = (source: string): unknown => {
  try {
    return JSON.parse(source);
  } catch {
    return null;
  }
};

export const useScreenMobileDrawingEditorViewModel = ({
  surface,
  screenKey,
  source,
  fields,
}: ScreenMobileDrawingEditorProps): ScreenMobileDrawingEditorViewModel => {
  const [chosenId, setRecordId] = useState('');
  const listVm = useRecordListViewModel({
    screenKey,
    savedFiltersKey: `mobile-drawing-preview:${screenKey}`,
    ignoreNavigationIntent: true,
  });
  const listResolvers = useCardTemplateResolvers(listVm);
  // A pré-visualização é INERTE: o atalho de um campo (`link`) aparece, mas não abre aba nenhuma.
  const cardResolvers = useMemo<CardTemplateResolvers>(() => ({
    ...listResolvers,
    fieldLink: (one, fieldKey) => (listResolvers.fieldLink(one, fieldKey) ? noop : null),
  }), [listResolvers]);
  const recordFields = useResolvedFields(listVm.definition?.fields ?? NO_FIELDS);

  const designFields = useMemo(() => (surface === 'card' ? fields : fields.filter((field) => !field.hidden)), [surface, fields]);
  const vocabulary = useMemo(
    () => (surface === 'card' ? MOBILE_CARD_DESIGNER_VOCABULARY : mobileDetailDesignerVocabulary(designFields)),
    [surface, designFields],
  );
  const defaultSource = useMemo(() => JSON.stringify({ body: vocabulary.defaultBody() }, null, 2), [vocabulary]);

  const card = useMemo(() => (surface === 'card' ? readMobileCard(parsed(source)) : undefined), [surface, source]);
  const detail = useMemo(() => (surface === 'detail' ? readMobileDetail(parsed(source)) : undefined), [surface, source]);

  const record = useMemo(
    () => listVm.records.find((one) => one.id === chosenId) ?? listVm.records[0] ?? null,
    [listVm.records, chosenId],
  );
  const recordOptions = useMemo<SearchSelectOption[]>(
    () => listVm.records.slice(0, PREVIEW_RECORD_LIMIT).map((one) => ({ value: one.id, label: cardResolvers.title(one) || one.id })),
    [listVm.records, cardResolvers],
  );
  const recordValues = useMemo(() => (record ? buildInitialFormValues(recordFields, record) : {}), [recordFields, record]);
  const isHiddenWhen = useMemo(
    () => (expression: string | undefined) => !!record && cardResolvers.isHidden(record, expression),
    [record, cardResolvers],
  );

  return {
    vocabulary,
    defaultSource,
    designFields,
    record,
    recordId: record?.id ?? '',
    recordTitle: record ? cardResolvers.title(record) : '',
    recordOptions,
    setRecordId,
    screenIcon: listVm.definition?.icon ?? '',
    cardBody: card?.body ?? DEFAULT_MOBILE_CARD_BODY,
    cardAccent: record && card?.accent ? listVm.getCardAccentColor(record, card.accent.field) : undefined,
    cardResolvers,
    detailBody: detail?.body ?? null,
    collection: listVm.collection,
    recordFields,
    recordValues,
    isHiddenWhen,
    ignoreOpen: noop,
  };
};

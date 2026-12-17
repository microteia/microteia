import { useCallback, useMemo, useState } from 'react';
import { useCustomFieldsSectionViewModel } from '../CustomFieldsSection/CustomFieldsSection.viewmodel';
import { useCustomFieldListing } from '../../../hooks/useCustomFieldListing';
import { isEmptyFieldValue, readValueByPath } from '../../../../domain/services/customFieldValues';
import { readFieldKeys, resolveReadingNodes } from '../../../shared/entityScreen/resolveRecordReading';
import type { ReadingContent, ReadingNode } from '../../../shared/entityScreen/resolveRecordReading';
import { useLabel } from '../../../shared/i18n/useT';
import type { MobileDetailNode } from '../../../../domain/schema/ui/mobileTemplate';
import type { CustomFieldValue, EntityRecord, FieldDefinition } from '../../../../domain/entities';

export interface RecordReadingProps {
  collection: string;
  fields: FieldDefinition[];
  values: Record<string, CustomFieldValue>;
  record: EntityRecord;
  /** O desenho da tela (`mobile.detail`). Ausente = os campos na ordem do formulário. */
  body?: readonly MobileDetailNode[] | null;
  /** O `hiddenWhen` de um nó, no escopo das ações do registro. */
  isHiddenWhen: (expression: string | undefined) => boolean;
  /** Pré-visualização: a referência mostra o nome e não leva a lugar nenhum. */
  inert?: boolean;
}

export interface ReadingItem {
  key: string;
  label: string;
  content: ReadingContent;
}

export interface ReadingGroup {
  key: string;
  section: string | null;
  items: ReadingItem[];
}

export interface RecordReadingViewModel {
  /** O desenho respondido. Vazio = os campos são mostrados direto, sem "Todos os campos". */
  drawn: ReadingNode[];
  groups: ReadingGroup[];
  /** O desenho deixou de fora algum campo preenchido que a pessoa pode ver. */
  hasMore: boolean;
  isExpanded: boolean;
  toggleExpanded: () => void;
}

const ignoreEdit = (): void => undefined;
const NO_NODES: ReadingNode[] = [];

/** Os dígitos e o `+` de um telefone escrito de qualquer jeito — o que o discador aceita. */
const dialable = (text: string): string => text.replace(/[^\d+]/g, '');

const idsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((id): id is string => typeof id === 'string' && id !== '');

/**
 * A LEITURA dos dados de um registro. Os valores e as regras de esconder campo são os do formulário — vêm do
 * mesmo view model —; o que muda é a forma: texto formatado em vez de controle, e campo vazio não ocupa linha.
 * O desenho arranja esses campos e não concede nenhum: o que o formulário esconde continua escondido.
 */
export const useRecordReadingViewModel = ({
  collection,
  fields,
  values,
  record,
  body,
  isHiddenWhen,
  inert = false,
}: RecordReadingProps): RecordReadingViewModel => {
  const label = useLabel();
  const [isExpanded, setIsExpanded] = useState(false);
  const { groups: fieldGroups, isFieldHidden, referenceOpener } = useCustomFieldsSectionViewModel({
    entity: collection,
    fields,
    values,
    onChange: ignoreEdit,
    disabled: true,
  });
  const { displayValue, fieldItem } = useCustomFieldListing(fields);

  const contentOf = useCallback((field: FieldDefinition, options?: { badges?: boolean }): ReadingContent | null => {
    const value = readValueByPath(record as object, field.key) as CustomFieldValue;
    if (isEmptyFieldValue(value)) return null;
    if (field.type === 'reference') {
      const open = inert ? null : referenceOpener(field);
      // Um id por vez: o texto junto de uma lista de referências não diz qual nome leva a qual registro.
      const single = { ...field, key: 'id', multi: false };
      return {
        kind: 'references',
        references: idsOf(value).map((id) => ({
          id,
          title: displayValue({ id }, single),
          ...(open ? { onOpen: () => open(id) } : {}),
        })),
      };
    }
    const item = fieldItem(record, field, options);
    if (item.badges && item.badges.length > 0) return { kind: 'badges', badges: item.badges };
    if (field.type === 'file' && typeof value === 'string') {
      return { kind: 'link', text: item.value, href: value, external: true };
    }
    if (typeof value === 'string' && field.contact === 'email') {
      return { kind: 'link', text: item.value, href: `mailto:${value.trim()}`, external: false };
    }
    if (typeof value === 'string' && field.contact === 'phone' && dialable(value)) {
      return { kind: 'link', text: item.value, href: `tel:${dialable(value)}`, external: false };
    }
    return { kind: item.type === 'markdown' ? 'markdown' : 'text', text: item.value };
  }, [record, inert, referenceOpener, displayValue, fieldItem]);

  const groups = useMemo<ReadingGroup[]>(() => fieldGroups.flatMap((group, index) => {
    const items = group.fields.flatMap((field): ReadingItem[] => {
      if (isFieldHidden(field)) return [];
      const content = contentOf(field);
      return content ? [{ key: field.key, label: label(field.label), content }] : [];
    });
    return items.length > 0
      ? [{ key: `${index}:${group.section ?? ''}`, section: group.section ? label(group.section) : null, items }]
      : [];
  }), [fieldGroups, isFieldHidden, contentOf, label]);

  const drawn = useMemo<ReadingNode[]>(() => {
    if (!body) return NO_NODES;
    return resolveReadingNodes(body, {
      isHidden: isHiddenWhen,
      label: (text) => label(text),
      field: (fieldKey, options) => {
        const field = fields.find((candidate) => candidate.key === fieldKey);
        return field && !isFieldHidden(field) ? { label: label(field.label), content: contentOf(field, options) } : undefined;
      },
    });
  }, [body, isHiddenWhen, label, fields, isFieldHidden, contentOf]);

  const hasMore = useMemo(() => {
    const read = new Set(readFieldKeys(drawn));
    return groups.some((group) => group.items.some((item) => !read.has(item.key)));
  }, [drawn, groups]);

  const toggleExpanded = useCallback(() => setIsExpanded((current) => !current), []);

  return { drawn, groups, hasMore, isExpanded, toggleExpanded };
};

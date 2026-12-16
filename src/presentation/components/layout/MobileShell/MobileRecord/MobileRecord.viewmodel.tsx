import { useCallback, useEffect, useMemo, useRef } from 'react';
import { useViewDynamicRecordViewModel } from '../../../../pages/ViewDynamicRecord/ViewDynamicRecord.viewmodel';
import type { ViewDynamicRecordViewModel } from '../../../../pages/ViewDynamicRecord/ViewDynamicRecord.viewmodel';
import { useCustomFieldsSectionViewModel } from '../../../ui/CustomFieldsSection/CustomFieldsSection.viewmodel';
import { useCustomFieldListing } from '../../../../hooks/useCustomFieldListing';
import type { CustomFieldBadgeItem } from '../../../../hooks/useCustomFieldListing';
import { isEmptyFieldValue, readValueByPath } from '../../../../../domain/services/customFieldValues';
import { useAuthorization } from '../../../../../stores/useAuthorization';
import { screenReadPermission } from '../../../../../domain/services/screenDataCollection';
import { useLabel, useT } from '../../../../shared/i18n/useT';
import type { EntityDocumentsController } from '../../../../shared/entityScreen/types';
import type { CustomFieldValue, EntityRecord, FieldDefinition } from '../../../../../domain/entities';

export interface MobileReference {
  id: string;
  title: string;
  /** Ausente = a pessoa não lê aquela coleção, ou nenhuma tela a descreve. */
  onOpen?: () => void;
}

/** O valor de um campo, já na forma em que o celular o mostra. */
export type MobileFieldContent =
  | { kind: 'text'; text: string }
  | { kind: 'markdown'; text: string }
  | { kind: 'badges'; badges: CustomFieldBadgeItem[] }
  /** Arquivo, e-mail ou telefone: o toque faz o que o telefone já sabe fazer. */
  | { kind: 'link'; text: string; href: string; external: boolean }
  | { kind: 'references'; references: MobileReference[] };

export interface MobileFieldItem {
  key: string;
  label: string;
  content: MobileFieldContent;
}

export interface MobileFieldGroup {
  key: string;
  section: string | null;
  items: MobileFieldItem[];
}

export interface MobileRecordTab {
  key: string;
  label: string;
}

export interface MobileRecordViewModel {
  status: 'loading' | 'unavailable' | 'forbidden' | 'not-found' | 'ready';
  detail: ViewDynamicRecordViewModel;
  title: string;
  tabs: MobileRecordTab[];
  groups: MobileFieldGroup[];
  docsController: EntityDocumentsController;
}

const ignoreEdit = (): void => undefined;

/** Os dígitos e o `+` de um telefone escrito de qualquer jeito — o que o discador aceita. */
const dialable = (text: string): string => text.replace(/[^\d+]/g, '');

const idsOf = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((id): id is string => typeof id === 'string' && id !== '');

/**
 * A LEITURA de um registro no celular. Os valores, as regras de esconder campo, as travas e as abas são os
 * mesmos do formulário do computador — vêm dos mesmos view models —; o que muda é só a forma: texto
 * formatado em vez de controle, e campo vazio não ocupa linha.
 */
export const useMobileRecordViewModel = (tabKey: string, active: boolean): MobileRecordViewModel => {
  const detail = useViewDynamicRecordViewModel(tabKey, { readOnly: true });
  const { can } = useAuthorization();
  const t = useT('core.ui');
  const label = useLabel();
  const { definition, record, sortedFields, formValues, collection, reread } = detail;

  // Quem volta a esta tela pode ter acabado de pedir a alteração ao assistente: o que estava embaixo,
  // montado, mostra o valor de antes. Uma leitura, e só na volta.
  const wasActiveRef = useRef(active);
  useEffect(() => {
    const returned = active && !wasActiveRef.current;
    wasActiveRef.current = active;
    if (returned) reread().catch((error: unknown) => console.warn('[MobileRecord reread]', error));
  }, [active, reread]);

  const section = useCustomFieldsSectionViewModel({
    entity: collection,
    fields: sortedFields,
    values: formValues,
    onChange: ignoreEdit,
    disabled: true,
  });
  const { groups: fieldGroups, isFieldHidden, referenceOpener } = section;
  const { displayValue, fieldItem } = useCustomFieldListing(sortedFields);

  const contentOf = useCallback((source: EntityRecord, field: FieldDefinition): MobileFieldContent | null => {
    const value = readValueByPath(source as object, field.key) as CustomFieldValue;
    if (isEmptyFieldValue(value)) return null;
    if (field.type === 'reference') {
      const open = referenceOpener(field);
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
    const item = fieldItem(source, field);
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
  }, [referenceOpener, displayValue, fieldItem]);

  const groups = useMemo<MobileFieldGroup[]>(() => {
    if (!record) return [];
    return fieldGroups.flatMap((group, index) => {
      const items = group.fields.flatMap((field): MobileFieldItem[] => {
        if (isFieldHidden(field)) return [];
        const content = contentOf(record, field);
        return content ? [{ key: field.key, label: label(field.label), content }] : [];
      });
      return items.length > 0
        ? [{ key: `${index}:${group.section ?? ''}`, section: group.section ? label(group.section) : null, items }]
        : [];
    });
  }, [record, fieldGroups, isFieldHidden, contentOf, label]);

  const tabs = useMemo<MobileRecordTab[]>(() => [
    { key: 'data', label: t('tab.data') },
    ...(definition?.hasNotes ? [{ key: 'notes', label: t('tab.notes') }] : []),
    ...(definition?.hasDocuments ? [{ key: 'documents', label: t('tab.documents') }] : []),
    ...detail.childTabs.filter((tab) => tab.mobile).map((tab) => ({ key: tab.key, label: tab.label })),
  ], [definition, detail.childTabs, t]);

  // Compartilhar no portal muda o documento: é alteração, e fica no computador como as outras.
  const docsController = useMemo(
    () => ({ ...detail.docsController, canShareInPortal: false }),
    [detail.docsController],
  );

  const status = ((): MobileRecordViewModel['status'] => {
    if (!definition || !detail.isAvailable) return detail.isLoadingDefinition ? 'loading' : 'unavailable';
    if (!can(screenReadPermission(definition))) return 'forbidden';
    if (detail.recordNotFound) return 'not-found';
    return record ? 'ready' : 'loading';
  })();

  return {
    status,
    detail,
    title: detail.recordTitle || label(definition?.titleSingular),
    tabs,
    groups,
    docsController,
  };
};

import { useCallback, useMemo, useState } from 'react';
import { useAuthorization } from '../../../stores/useAuthorization';
import { PERMISSION_RECORD_IMPORT_RUN, importPermissionId } from '../../../domain/schema/access';
import { importParentFieldIssue } from '../../../domain/schema/recordImportReference';
import type { RecordImportParent } from '../../../domain/schema/recordImport';
import { useSchemaContext } from '../useSchemaContext';
import type { ContainerImportParent } from './useContainerImportParent';

/**
 * A importação por arquivo presa a um registro: o pai da aba, ou o container de trabalho na lista aberta
 * pelo menu (#119). O diálogo é o mesmo da lista própria da tela; o que muda é que o vínculo sai do
 * mapeamento e o servidor o grava em cada linha.
 */
export interface RecordListImport {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  parent: RecordImportParent;
  /** O título da tela, já resolvido — o diálogo diz ONDE os registros vão entrar. */
  screenTitle: string;
  /** Presa ao container de trabalho, o título dele; presa ao pai da aba, `null`. */
  containerTitle: string | null;
}

export interface ParentRecordImportSource {
  collection: string;
  /** Os campos da trava e o registro aberto. Ausente, a lista não é de uma aba de pai. */
  parent?: { fieldKeys: string[]; recordId: string };
  /** O container de trabalho, que só vale na lista SEM pai: a aba de um registro já diz a qual ele pertence. */
  container?: ContainerImportParent | null;
  screenTitle: string;
  isAvailable: boolean;
  /** A tela FILHA declara a importação (`allowImport`): a aba mostra os registros dela. */
  allowImport: boolean;
  canCreate: boolean;
  canUpdate: boolean;
}

/**
 * Só a trava por UM campo de referência a um registro só: com vários campos, a linha não diria por qual
 * deles o pai entra; num `multi`, gravar o pai substituiria os outros ids da lista. Fora disso — na tela
 * filha que não declara `allowImport`, para quem não tem `record-import.run` ou `<coleção>.import`, ou
 * não pode criar NEM alterar na coleção — não há botão: oferecer o que viria todo recusado é fazer a
 * pessoa descobrir o próprio acesso por tentativa.
 */
export const useParentRecordImport = (source: ParentRecordImportSource): RecordListImport | null => {
  const { collection, parent, container, screenTitle, isAvailable, allowImport, canCreate, canUpdate } = source;
  const { can } = useAuthorization();
  const ctx = useSchemaContext();
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);

  const fieldKey = parent
    ? (parent.fieldKeys.length === 1 ? parent.fieldKeys[0] : null)
    : container?.fieldKey ?? null;
  const recordId = parent ? parent.recordId : container?.recordId ?? '';
  const containerTitle = !parent && container ? container.title : null;
  const eligible = isAvailable
    && allowImport
    && fieldKey !== null
    && recordId !== ''
    && (canCreate || canUpdate)
    && can(PERMISSION_RECORD_IMPORT_RUN)
    && can(importPermissionId(collection))
    && importParentFieldIssue(ctx, collection, fieldKey) === null;

  return useMemo(
    () => (eligible && fieldKey
      ? { isOpen, open, close, parent: { fieldKey, recordId }, screenTitle, containerTitle }
      : null),
    [eligible, fieldKey, recordId, isOpen, open, close, screenTitle, containerTitle],
  );
};

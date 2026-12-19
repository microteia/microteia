import { useCallback, useEffect, useRef } from 'react';
import type { EntityRecord, ScreenDefinition } from '../../domain/entities';
import { isMemberReferenceField } from '../../domain/schema/memberVisibility';
import type { UiNavFilter } from '../../domain/schema/ui/uiExtensionPoints';
import type { RecordQuerySpec } from '../../domain/services/recordListQuery';
import { screenDataCollection } from '../../domain/services/screenDataCollection';
import { viewerViaOf } from '../../domain/usecases/plugins/navFilters';
import { recordQueryKey } from '../../stores/useRecordQuery';
import { useRecords } from '../../stores/useRecords';

/** O teto do `in` da listagem: acima dele o filtro sairia do servidor, e ninguém é tantos registros de um cadastro. */
export const VIEWER_LINKS_MAX = 30;

/**
 * Quanto o clique espera pelo cadastro. Sem rede a consulta pode não responder nunca, e um atalho que não
 * abre é pior do que a lista aberta sem o filtro — com o aviso dizendo por quê.
 */
export const VIEWER_LINKS_TIMEOUT_MS = 10_000;

/**
 * Um termo `viewer: { via }` (#164) já resolvido contra as telas DESTE escritório: o cadastro que a
 * referência aponta e a consulta que acha nele os registros de quem olha. `query` ausente quando o
 * escritório não tem como responder — o cadastro sumiu, ou o campo dele deixou de apontar `members`.
 */
export interface ViewerLinkTerm {
  termKey: string;
  via: string;
  register?: ScreenDefinition;
  query?: RecordQuerySpec;
}

/**
 * A tela do cadastro que a referência aponta. `refEntity` nomeia a COLEÇÃO, como todo vínculo — o selo e o
 * atalho para o registro já a liam assim, e o filtro procurava pela chave da tela: um cadastro declarado com
 * `key: 'pessoas', dataCollection: 'persons'` nunca era achado, e a lista abria sem o termo (#172).
 *
 * Mais de uma tela pode descrever a coleção (a nua, que a instalação grava com o nome dela, e a declarada):
 * vale a que tem o campo `via` apontando `members`. A chave da tela fica como último recurso, pela mesma
 * razão de `useReferenceOpener` — declarações antigas gravaram a chave onde hoje se grava a coleção.
 */
export const viewerRegisterScreen = (
  refEntity: string,
  via: string,
  screens: readonly ScreenDefinition[],
): ScreenDefinition | undefined => {
  const byCollection = screens.filter((candidate) => screenDataCollection(candidate) === refEntity);
  const pool = byCollection.length > 0 ? byCollection : screens.filter((candidate) => candidate.id === refEntity);
  return pool.find((candidate) => candidate.fields.some((field) => field.key === via && isMemberReferenceField(field))) ?? pool[0];
};

/**
 * Os termos `viewer: { via }` do filtro, com a consulta de cada um. É no clique, e não no pacote, porque os
 * nomes vêm da tela INSTALADA: a referência pode apontar `pessoas_2`, e o pacote só conhecia `pessoas`.
 */
export const viewerLinkTerms = (
  filter: readonly UiNavFilter[],
  screen: ScreenDefinition | undefined,
  screens: readonly ScreenDefinition[],
  viewerId: string,
): ViewerLinkTerm[] => filter.flatMap((term): ViewerLinkTerm[] => {
  const via = viewerViaOf(term);
  if (via === null) return [];
  const field = screen?.fields.find((candidate) => candidate.key === term.key);
  const register = field?.type === 'reference' && field.refEntity
    ? viewerRegisterScreen(field.refEntity, via, screens)
    : undefined;
  const viaField = register?.fields.find((candidate) => candidate.key === via);
  if (!register || !viaField || !isMemberReferenceField(viaField) || !viewerId) return [{ termKey: term.key, via, register }];
  return [{
    termKey: term.key,
    via,
    register,
    query: {
      collection: screenDataCollection(register),
      limit: VIEWER_LINKS_MAX,
      anyOf: [],
      allOf: [{ field: via, op: viaField.multi ? 'array-contains' : '==', value: viewerId }],
      range: null,
      orderBy: null,
    },
  }];
});

/**
 * Os ids dos registros que apontam quem olha, conferidos de novo em memória: quem só lê o que o nomeia
 * recebe a janela restrita no lugar da consulta (a regra recusaria somar a igualdade à visibilidade), e é
 * esta conferência que a deixa com a mesma resposta — a mesma razão do `useRecordsWhere`.
 */
export const linkedRecordIds = (records: readonly EntityRecord[], via: string, viewerId: string): string[] =>
  records
    .filter((record) => {
      const value = (record as unknown as Record<string, unknown>)[via];
      return Array.isArray(value) ? value.includes(viewerId) : value === viewerId;
    })
    .map((record) => record.id)
    .slice(0, VIEWER_LINKS_MAX);

/**
 * Responde, por chave de termo, os registros do cadastro que apontam quem olha. A consulta passa pelo
 * `RecordStore` — e não pelo repositório — porque é ele que soma a visibilidade por registro de quem lê; e
 * é assinada só durante o clique, porque o menu assinar todos os cadastros seria leitura contínua por uma
 * pergunta feita às vezes. Solta, ela ainda vive a carência do store: o segundo clique é imediato, e o chip
 * da lista tem o registro para dar nome.
 */
export const useViewerLinks = (): ((terms: readonly ViewerLinkTerm[], viewerId: string) => Promise<Record<string, string[]>>) => {
  const { watchQuery, queryResults } = useRecords();
  const latest = useRef(queryResults);
  const waiters = useRef(new Set<() => void>());

  useEffect(() => {
    latest.current = queryResults;
    for (const waiter of [...waiters.current]) waiter();
  }, [queryResults]);

  return useCallback((terms, viewerId) => {
    const asked = terms.flatMap((term) => (term.query ? [{ term, query: term.query, key: recordQueryKey(term.query) }] : []));
    const answer = (): Record<string, string[]> => Object.fromEntries(terms.map((term) => {
      const found = asked.find((item) => item.term === term);
      return [term.termKey, found ? linkedRecordIds(latest.current[found.key] ?? [], term.via, viewerId) : []];
    }));
    if (asked.length === 0) return Promise.resolve(answer());

    const releases = asked.map((item) => watchQuery(item.query));
    return new Promise((resolve) => {
      let done = false;
      const check = (): void => {
        if (asked.every((item) => latest.current[item.key] !== undefined)) finish();
      };
      const finish = (): void => {
        if (done) return;
        done = true;
        waiters.current.delete(check);
        clearTimeout(timer);
        resolve(answer());
        releases.forEach((release) => release());
      };
      const timer = setTimeout(finish, VIEWER_LINKS_TIMEOUT_MS);
      waiters.current.add(check);
      check();
    });
  }, [watchQuery]);
};

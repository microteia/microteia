// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EntityRecord, ScreenDefinition } from '../../domain/entities';
import { recordQueryKey } from '../../stores/useRecordQuery';
import {
  VIEWER_LINKS_MAX, VIEWER_LINKS_TIMEOUT_MS, linkedRecordIds, useViewerLinks, viewerLinkTerms, viewerRegisterScreen,
} from './useViewerLinks';

const store = vi.hoisted(() => ({
  queryResults: {} as Record<string, EntityRecord[]>,
  watched: [] as unknown[],
  released: 0,
}));

vi.mock('../../stores/useRecords', () => ({
  useRecords: () => ({
    queryResults: store.queryResults,
    watchQuery: (spec: unknown) => {
      store.watched.push(spec);
      return () => { store.released += 1; };
    },
  }),
}));

const screenOf = (id: string, fields: Partial<ScreenDefinition['fields'][number]>[], extra: Partial<ScreenDefinition> = {}): ScreenDefinition =>
  ({ id, titleSingular: id, titlePlural: id, fields, ...extra }) as unknown as ScreenDefinition;

const deadlines = screenOf('deadlines', [
  { key: 'responsibleId', type: 'reference', refEntity: 'people_2' },
  { key: 'status', type: 'select' },
]);
const people = screenOf('people_2', [
  { key: 'memberId', type: 'reference', refEntity: 'members' },
  { key: 'deputies', type: 'reference', refEntity: 'members', multi: true },
  { key: 'teamId', type: 'reference', refEntity: 'teams' },
]);
const screens = [deadlines, people];
const record = (id: string, values: Record<string, unknown>): EntityRecord => ({ id, collection: 'people_2', ...values }) as unknown as EntityRecord;

describe('viewerLinkTerms (#164)', () => {
  it('monta a consulta no cadastro INSTALADO, pela igualdade do campo de membro', () => {
    const [term] = viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'memberId' } }], deadlines, screens, 'ana');
    expect(term.register?.id).toBe('people_2');
    expect(term.query).toEqual({
      collection: 'people_2', limit: VIEWER_LINKS_MAX, anyOf: [],
      allOf: [{ field: 'memberId', op: '==', value: 'ana' }], range: null, orderBy: null,
    });
  });

  it('o campo de membro múltiplo pergunta por pertinência', () => {
    const [term] = viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'deputies' } }], deadlines, screens, 'ana');
    expect(term.query?.allOf).toEqual([{ field: 'deputies', op: 'array-contains', value: 'ana' }]);
  });

  it('a tela vinculada a outra coleção consulta a coleção de destino', () => {
    const bound = screenOf('people_2', people.fields, { dataCollection: 'staff' } as Partial<ScreenDefinition>);
    const [term] = viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'memberId' } }], deadlines, [deadlines, bound], 'ana');
    expect(term.query?.collection).toBe('staff');
  });

  it('acha o cadastro pela COLEÇÃO que a referência nomeia, e não pela chave da tela (#172)', () => {
    const tasks = screenOf('prazos', [{ key: 'responsibleId', type: 'reference', refEntity: 'persons' }], { dataCollection: 'deadlines' } as Partial<ScreenDefinition>);
    const register = screenOf('pessoas', people.fields, { dataCollection: 'persons' } as Partial<ScreenDefinition>);
    const [term] = viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'memberId' } }], tasks, [tasks, register], 'ana');
    expect(term.register?.id).toBe('pessoas');
    expect(term.query?.collection).toBe('persons');
  });

  it('entre as telas da mesma coleção, vale a que declara o via (#172)', () => {
    const tasks = screenOf('prazos', [{ key: 'responsibleId', type: 'reference', refEntity: 'persons' }]);
    const bare = screenOf('persons', []);
    const register = screenOf('pessoas', people.fields, { dataCollection: 'persons' } as Partial<ScreenDefinition>);
    expect(viewerRegisterScreen('persons', 'memberId', [tasks, bare, register])?.id).toBe('pessoas');
    const [term] = viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'memberId' } }], tasks, [tasks, bare, register], 'ana');
    expect(term.query?.collection).toBe('persons');
  });

  it('sem como responder neste escritório, o termo vem sem consulta — e quem chama avisa', () => {
    const terms = [
      ...viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'teamId' } }], deadlines, screens, 'ana'),
      ...viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'memberId' } }], deadlines, [deadlines], 'ana'),
      ...viewerLinkTerms([{ key: 'status', viewer: { via: 'memberId' } }], deadlines, screens, 'ana'),
      ...viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'memberId' } }], deadlines, screens, ''),
    ];
    expect(terms.map((term) => term.query)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('ignora os outros termos do filtro', () => {
    expect(viewerLinkTerms([{ key: 'status', values: ['open'] }, { key: 'responsibleId', viewer: true }], deadlines, screens, 'ana'))
      .toEqual([]);
  });
});

describe('linkedRecordIds', () => {
  it('confere de novo em memória: a janela restrita no lugar da consulta não vira "meus"', () => {
    const records = [
      record('p1', { memberId: 'ana' }),
      record('p2', { memberId: 'bia' }),
      record('p3', { deputies: ['bia', 'ana'] }),
    ];
    expect(linkedRecordIds(records, 'memberId', 'ana')).toEqual(['p1']);
    expect(linkedRecordIds(records, 'deputies', 'ana')).toEqual(['p3']);
  });
});

describe('useViewerLinks', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    store.queryResults = {};
    store.watched = [];
    store.released = 0;
  });
  afterEach(() => vi.useRealTimers());

  const terms = viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'memberId' } }], deadlines, screens, 'ana');
  const key = recordQueryKey(terms[0].query!);

  it('espera a consulta responder, devolve os ids e solta a assinatura', async () => {
    const { result, rerender } = renderHook(() => useViewerLinks());
    let answer: Record<string, string[]> | null = null;
    void result.current(terms, 'ana').then((links) => { answer = links; });
    expect(store.watched).toEqual([terms[0].query]);
    await act(async () => { await Promise.resolve(); });
    expect(answer).toBeNull();

    store.queryResults = { [key]: [record('p1', { memberId: 'ana' }), record('p9', { memberId: 'bia' })] };
    await act(async () => { rerender(); await Promise.resolve(); });

    expect(answer).toEqual({ responsibleId: ['p1'] });
    expect(store.released).toBe(1);
  });

  it('com a resposta já em mãos (o segundo clique), responde sem esperar', async () => {
    store.queryResults = { [key]: [record('p1', { memberId: 'ana' })] };
    const { result } = renderHook(() => useViewerLinks());
    await expect(result.current(terms, 'ana')).resolves.toEqual({ responsibleId: ['p1'] });
  });

  it('sem resposta no prazo, devolve vazio — o atalho abre, com o aviso de quem chama', async () => {
    const { result } = renderHook(() => useViewerLinks());
    const pending = result.current(terms, 'ana');
    await act(async () => { vi.advanceTimersByTime(VIEWER_LINKS_TIMEOUT_MS); });
    await expect(pending).resolves.toEqual({ responsibleId: [] });
    expect(store.released).toBe(1);
  });

  it('o termo sem consulta não assina nada', async () => {
    const { result } = renderHook(() => useViewerLinks());
    const orphan = viewerLinkTerms([{ key: 'responsibleId', viewer: { via: 'teamId' } }], deadlines, screens, 'ana');
    await expect(result.current(orphan, 'ana')).resolves.toEqual({ responsibleId: [] });
    expect(store.watched).toEqual([]);
  });
});

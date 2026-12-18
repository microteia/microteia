import { describe, expect, it } from 'vitest';
import type { ScreenDefinition } from '../../../../domain/entities';
import type { QualifiedContribution } from '../../../../domain/schema/plugin/contribution';
import { buildChildNewTabKey, buildCloneTabKey, buildListTabKey, buildNewTabKey, buildViewTabKey } from '../../../../shared/constants/dynamicScreenKeys';
import { recordLinkTabKey } from '../../../../domain/schema/recordLink';
import { resolveMobileTarget } from './shellTarget';

const screen = (id: string, over: Partial<ScreenDefinition> = {}): ScreenDefinition =>
  ({ id, titleSingular: id, titlePlural: id, fields: [], enabled: true, ...over }) as ScreenDefinition;

const page = (metadata: Record<string, unknown>): QualifiedContribution =>
  ({ pluginId: 'p', point: 'ui.page', metadata, id: String(metadata.key) }) as unknown as QualifiedContribution;

const SCREENS = [screen('clientes'), screen('avisos', { recordTabPrefix: 'aviso:' })];

describe('resolveMobileTarget', () => {
  it('a lista e o registro de qualquer tela abrem, esteja ela no menu ou não', () => {
    expect(resolveMobileTarget(buildListTabKey('clientes'), [], SCREENS).kind).toBe('list');
    expect(resolveMobileTarget(buildViewTabKey('clientes', '1'), [], SCREENS).kind).toBe('record');
  });

  it('um registro novo é da versão completa, a menos que a tela declare `mobile.create` (#165)', () => {
    expect(resolveMobileTarget(buildNewTabKey('clientes'), [], SCREENS).kind).toBe('unavailable');
    const comCriar = [screen('clientes', { mobile: { enabled: false, create: true } })];
    expect(resolveMobileTarget(buildNewTabKey('clientes'), [], comCriar).kind).toBe('create');
    expect(resolveMobileTarget(buildChildNewTabKey('clientes', 'pais', 'p1', 'pai'), [], comCriar).kind).toBe('create');
    expect(resolveMobileTarget(buildCloneTabKey('clientes', '1'), [], comCriar).kind).toBe('unavailable');
    expect(resolveMobileTarget(buildNewTabKey('clientes'), [], [screen('clientes', { mobile: { enabled: true, create: false } })]).kind)
      .toBe('unavailable');
  });

  it('o link do registro vai para a aba dele', () => {
    expect(resolveMobileTarget(recordLinkTabKey({ collection: 'clientes', recordId: '1' }), [], SCREENS))
      .toEqual({ kind: 'redirect', tabKey: buildViewTabKey('clientes', '1') });
    expect(resolveMobileTarget(recordLinkTabKey({ collection: 'sumiu', recordId: '1' }), [], SCREENS).kind).toBe('unavailable');
  });

  it('a aba própria de uma extensão sem versão de celular abre na leitura genérica', () => {
    expect(resolveMobileTarget('aviso:9', [page({ key: '', keyPrefix: 'aviso:' })], SCREENS))
      .toEqual({ kind: 'redirect', tabKey: buildViewTabKey('avisos', '9') });
  });

  it('a mesma aba, se a página declara `mobile`, é a da extensão', () => {
    expect(resolveMobileTarget('aviso:9', [page({ key: '', keyPrefix: 'aviso:', mobile: true })], SCREENS).kind).toBe('page');
  });

  it('a página que não declara o celular não abre nele', () => {
    expect(resolveMobileTarget('form-design', [page({ key: 'form-design' })], SCREENS).kind).toBe('unavailable');
  });

  it('a página que é a lista de uma tela abre na lista genérica', () => {
    expect(resolveMobileTarget('clientes', [page({ key: 'clientes' })], SCREENS))
      .toEqual({ kind: 'redirect', tabKey: buildListTabKey('clientes') });
  });
});

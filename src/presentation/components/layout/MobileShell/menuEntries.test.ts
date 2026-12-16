import { describe, expect, it } from 'vitest';
import type { ScreenDefinition } from '../../../../domain/entities';
import type { UiNavMetadata } from '../../../../domain/schema/ui/uiExtensionPoints';
import { buildListTabKey } from '../../../../shared/constants/dynamicScreenKeys';
import { mobileMenuEntries } from './menuEntries';
import type { MobileMenuSource } from './menuEntries';

const screen = (id: string, over: Partial<ScreenDefinition> = {}): ScreenDefinition =>
  ({ id, titleSingular: id, titlePlural: `${id}s`, icon: 'file', fields: [], enabled: true, ...over }) as ScreenDefinition;

const nav = (key: string, over: Partial<UiNavMetadata> = {}): UiNavMetadata =>
  ({ key, label: `atalho ${key}`, icon: 'star', ...over }) as UiNavMetadata;

const entriesOf = (over: Partial<MobileMenuSource>) => mobileMenuEntries({
  navItems: [],
  resolveEntry: (item) => ({ tabKey: item.screen ? buildListTabKey(item.screen) : item.key ?? '' }),
  screens: [],
  isMobilePage: () => false,
  barPageKeys: new Set(),
  ...over,
});

describe('mobileMenuEntries', () => {
  it('só entra a tela que se declara para o celular', () => {
    const screens = [screen('a', { mobile: { enabled: true } }), screen('b'), screen('c', { mobile: { enabled: false } })];
    expect(entriesOf({ screens }).map((item) => item.label)).toEqual(['as']);
  });

  it('a posição declarada vem antes das telas sem posição', () => {
    const screens = [
      screen('a', { mobile: { enabled: true } }),
      screen('b', { mobile: { enabled: true, order: 2 } }),
      screen('c', { mobile: { enabled: true, order: 1 } }),
    ];
    expect(entriesOf({ screens }).map((item) => item.label)).toEqual(['cs', 'bs', 'as']);
  });

  it('o atalho do menu traz o rótulo e o selo dele, e a tela não entra de novo pelo nome', () => {
    const badge = { collection: 'a', when: 'true' };
    const items = entriesOf({
      screens: [screen('a', { mobile: { enabled: true } })],
      navItems: [nav('x', { screen: 'a', badge })],
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ label: 'atalho x', badge });
  });

  it('a tela escondida da barra lateral entra, porque ligá-la no celular é mais específico', () => {
    expect(entriesOf({ screens: [screen('a', { mobile: { enabled: true }, hideFromSidebar: true })] })).toHaveLength(1);
  });

  it('a filha só entra por um atalho', () => {
    const child = screen('f', { mobile: { enabled: true }, parentEntity: 'a', parentFieldKey: 'a', parentRelation: 'owned' });
    expect(entriesOf({ screens: [child] })).toHaveLength(0);
    expect(entriesOf({ screens: [child], navItems: [nav('x', { screen: 'f' })] })).toHaveLength(1);
  });

  it('a página entra quando cabe no celular e ainda não está na barra de baixo', () => {
    const navItems = [nav('tarefas'), nav('painel'), nav('admin')];
    const items = entriesOf({
      navItems,
      isMobilePage: (key) => key !== 'admin',
      barPageKeys: new Set(['tarefas']),
    });
    expect(items.map((item) => item.entry.tabKey)).toEqual(['painel']);
  });
});

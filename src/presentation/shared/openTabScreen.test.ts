import { describe, expect, it } from 'vitest';
import type { ScreenDefinition } from '../../domain/entities';
import { openTabScreen } from './openTabScreen';

const screen = (id: string, extra: Partial<ScreenDefinition> = {}): ScreenDefinition =>
  ({ id, titleSingular: id, titlePlural: id, fields: [], ...extra } as unknown as ScreenDefinition);
const screens = [screen('pedidos'), screen('agenda', { recordTabPrefix: 'agenda:' })];
const found = (tabKey: string) => {
  const open = openTabScreen(tabKey, screens);
  return open && [open.screen.id, open.recordId];
};

describe('openTabScreen — de que tela e registro uma aba trata (#160)', () => {
  it('a lista e o registro genéricos', () => {
    expect(found('dyn:pedidos')).toEqual(['pedidos', undefined]);
    expect(found('view-dyn:pedidos:p1')).toEqual(['pedidos', 'p1']);
  });

  it('a página própria da extensão, para a lista e para o registro', () => {
    expect(found('agenda')).toEqual(['agenda', undefined]);
    expect(found('agenda:e1')).toEqual(['agenda', 'e1']);
  });

  it('registro novo, página de administração e tela que saiu não são contexto', () => {
    expect(found('new-dyn:pedidos')).toBeNull();
    expect(found('screen-builder')).toBeNull();
    expect(found('view-dyn:outra:x')).toBeNull();
  });
});

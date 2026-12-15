import { describe, expect, it } from 'vitest';
import type { SurfaceSlotDescriptor } from '../../../shared/settings/useSettingsCatalog';
import { mountDockPanels } from './WorkspaceDock.viewmodel';

const slot = (key: string): SurfaceSlotDescriptor => ({ surface: 'dock.right', key, title: key, pluginId: 'p' });
const panels = [slot('assistant'), slot('notes')];

describe('mountDockPanels', () => {
  it('no mesmo escritório, a montagem é a mesma — fechar e reabrir o dock guarda o estado', () => {
    expect(mountDockPanels(panels, 'a').map((one) => one.instanceKey))
      .toEqual(mountDockPanels(panels, 'a').map((one) => one.instanceKey));
  });

  it('trocar de escritório muda a montagem de todo painel, e ele nasce de novo (#148)', () => {
    const before = mountDockPanels(panels, 'a').map((one) => one.instanceKey);
    const after = mountDockPanels(panels, 'b').map((one) => one.instanceKey);
    after.forEach((key, index) => expect(key).not.toBe(before[index]));
  });

  it('painéis distintos nunca dividem a montagem', () => {
    const keys = mountDockPanels(panels, 'a').map((one) => one.instanceKey);
    expect(new Set(keys).size).toBe(panels.length);
  });
});

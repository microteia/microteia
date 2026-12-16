import { describe, expect, it } from 'vitest';
import { mobileActionIssues, mobileOfferableActions, mobileRecordActions } from './mobileActions';

const action = (key: string, over: { command?: string; enabled?: boolean } = {}) => ({ id: `id-${key}`, key, ...over });
const ACTIONS = [
  action('complete'),
  action('reschedule'),
  action('link', { command: 'copyLink' }),
  action('copy', { command: 'clone' }),
  action('drop', { command: 'delete' }),
  action('detach', { command: 'unlink' }),
  action('off', { enabled: false }),
  action('elsewhere'),
];
const VIEW = ['id-reschedule', 'id-copy', 'id-complete', 'id-link', 'id-drop', 'id-detach', 'id-off', 'id-gone'];
const keys = (actions: { key: string }[]) => actions.map((one) => one.key);

describe('mobileRecordActions', () => {
  it('sem declaração, todas as do registro na ordem dele — menos duplicar, excluir, desvincular e as desligadas', () => {
    expect(keys(mobileRecordActions({ viewActionIds: VIEW }, ACTIONS))).toEqual(['reschedule', 'complete', 'link']);
    expect(keys(mobileRecordActions({ viewActionIds: VIEW, mobile: { actions: null } }, ACTIONS))).toHaveLength(3);
  });

  it('a lista escolhe e ordena; vazia, nenhuma', () => {
    const pick = (actions: string[]) => keys(mobileRecordActions({ viewActionIds: VIEW, mobile: { actions } }, ACTIONS));
    expect(pick(['complete', 'reschedule'])).toEqual(['complete', 'reschedule']);
    expect(pick([])).toEqual([]);
  });

  it('a que não está no registro, ou que o celular não oferece, não vira botão nem quando declarada', () => {
    expect(mobileRecordActions({ viewActionIds: VIEW, mobile: { actions: ['elsewhere', 'drop', 'off'] } }, ACTIONS)).toEqual([]);
  });

  it('o escritório escolhe entre as mesmas que o registro mostraria', () => {
    expect(keys(mobileOfferableActions({ viewActionIds: VIEW, mobile: { actions: [] } }, ACTIONS))).toEqual(['reschedule', 'complete', 'link']);
  });
});

describe('mobileActionIssues', () => {
  it('diz qual chave não viraria botão, e onde ela está', () => {
    const screen = { viewActionIds: VIEW, mobile: { actions: ['complete', 'elsewhere', 'drop'] } };
    expect(mobileActionIssues(screen, ACTIONS, 'screens[2].mobile')).toEqual([
      { message: '@core.records/mobile.issue.action-unknown', messageParams: { where: 'screens[2].mobile.actions[1]', action: 'elsewhere' } },
      { message: '@core.records/mobile.issue.action-excluded', messageParams: { where: 'screens[2].mobile.actions[2]', action: 'drop' } },
    ]);
  });
});

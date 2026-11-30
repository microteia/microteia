import { describe, expect, it, vi } from 'vitest';
import { notifyRecordKeyConflicts } from './recordKeyConflictNotifier';
import { createSchemaContext } from '../../domain/schema/screenEntity';
import type { RecordKeyAdoptionState } from '../../domain/schema/recordKeyAdoption';
import type { DispatchNotificationUseCase } from '../../domain/usecases/DispatchNotificationUseCase';

const field = (key: string, label: string) => ({ key, label, type: 'text' as const, required: false, order: 0, origin: 'plugin' as const });

const ctx = createSchemaContext([{
  id: 'movimentacoes',
  titleSingular: 'Movimentação',
  titlePlural: 'Movimentações',
  titleFieldKey: 'movementType',
  fields: [field('date', 'Data'), field('time', 'Hora'), field('movementType', 'Tipo')],
  keys: [{ name: 'fato', kind: 'unique', fields: ['date', 'time', 'movementType'] }],
}]);

const state = (issueCount: number): RecordKeyAdoptionState => ({
  status: 'done', pending: { fato: 'sig' }, adopted: {}, generation: 1, round: 1, cursor: null, leaseUntil: null,
  touchedAt: 0, attempts: 0, processed: 10, reserved: 8, failed: 0, failedIds: [], issues: [], issueCount, blocked: [],
  recheck: false,
});

const deps = () => {
  const execute = vi.fn(async () => ({ recipients: 1, delivered: {}, failed: {}, issues: [] }));
  return {
    execute,
    deps: {
      schemaContext: async () => ctx,
      dispatch: { execute } as unknown as DispatchNotificationUseCase,
    },
  };
};

describe('notifyRecordKeyConflicts', () => {
  it('nomeia a tela e a chave como a pessoa as lê — os rótulos dos campos — e leva à listagem', async () => {
    const { deps: d, execute } = deps();
    await notifyRecordKeyConflicts(d, 't1', 'movimentacoes', state(2));
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({
      params: { screen: 'Movimentações', keys: 'Data + Hora + Tipo', count: '2' },
      link: 'dyn:movimentacoes',
    }));
  });

  it('não traduz nada: manda os rótulos DECLARADOS, e quem entrega os traduz para cada leitor (#87)', async () => {
    const declared = createSchemaContext([{
      id: 'acme_contacts',
      titleSingular: '@acme.crm/contact.singular',
      titlePlural: '@acme.crm/contact.plural',
      titleFieldKey: 'taxId',
      fields: [field('taxId', '@acme.crm/contact.taxid')],
      keys: [{ name: 'taxid', kind: 'unique', fields: ['taxId'] }],
    }]);
    const { deps: d, execute } = deps();
    await notifyRecordKeyConflicts({ ...d, schemaContext: async () => declared }, 't1', 'acme_contacts', {
      ...state(1), pending: { taxid: 'sig' },
    });
    const request = (execute.mock.calls[0] as unknown[])[0] as {
      params: Record<string, string>;
      localizedParams: (resolve: (value: string) => string) => Record<string, string>;
    };
    expect(request.params.screen).toBe('@acme.crm/contact.plural');
    expect(request.localizedParams((value) => (value === '@acme.crm/contact.taxid' ? 'CPF' : value))).toEqual({ keys: 'CPF' });
  });

  it('sem conflito, não lê nada e não avisa', async () => {
    const { deps: d, execute } = deps();
    await notifyRecordKeyConflicts(d, 't1', 'movimentacoes', state(0));
    expect(execute).not.toHaveBeenCalled();
  });
});

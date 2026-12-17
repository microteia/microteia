// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FieldDefinition } from '../../../../domain/entities';
import { useAssistantApprovalCallViewModel } from './AssistantApprovalCall.viewmodel';

const mocks = vi.hoisted(() => ({ getById: vi.fn(), subscribeToMyOpenTasks: vi.fn() }));
const field = (key: string, label: string, extra: Partial<FieldDefinition> = {}): FieldDefinition =>
  ({ key, label, type: 'text', required: false, order: 0, origin: 'design', ...extra });
const FIELDS = [field('nome', 'Nome'), field('prazo', 'Prazo'), field('interno', 'Interno', { visibleIn: [] })];
const SCREENS = [{ id: 'pedidos', titleSingular: 'Pedido', titlePlural: 'Pedidos', titleFieldKey: 'nome', fields: FIELDS }];
const ACTIONS = [{ id: 'a1', title: 'Concluir', workflowId: 'w1' }];
const WORKFLOWS = [{ id: 'w1', name: 'Concluir pedido', parameters: [{ key: 'motivo', label: 'Motivo', type: 'String' }] }];
const DOCUMENT_TYPES = [{ key: 'acme_receipt', label: 'Comprovante' }];
const DI = {
  recordRepository: { getById: mocks.getById },
  workflowTaskRepository: { subscribeToMyOpenTasks: mocks.subscribeToMyOpenTasks },
};
const NONE: FieldDefinition[] = [];
const TENANT = { currentTenant: { id: 't1' } };
const AUTH = { user: { id: 'u1' } };

vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => DI }));
vi.mock('../../../../stores/useAuth', () => ({ useAuth: () => AUTH }));
vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => TENANT }));
vi.mock('../../../../stores/useScreenDefinitions', () => ({ useScreenDefinitions: () => ({ dynamicScreens: SCREENS }) }));
vi.mock('../../../../stores/useLookups', () => ({ useLookups: () => ({ getOptions: () => DOCUMENT_TYPES }) }));
vi.mock('../../../../stores/useActions', () => ({ useActions: () => ({ getAction: (id: string) => ACTIONS.find((one) => one.id === id) }) }));
vi.mock('../../../../stores/useWorkflowStore', () => ({ useWorkflowStore: () => ({ workflows: WORKFLOWS }) }));
vi.mock('../../../shared/useEnsureReferencedRecords', () => ({ useEnsureReferencedRecords: () => undefined }));
vi.mock('../../../shared/useEntityFormFields', () => ({
  useEntityFormFields: () => ({ fields: NONE, addedFields: NONE }),
  useResolvedFields: (fields: FieldDefinition[]) => fields,
}));
vi.mock('../../../hooks/useCustomFieldListing', () => {
  const displayValue = (values: Record<string, unknown>, { key }: { key: string }) => String(values[key] ?? '—');
  return { useCustomFieldListing: () => ({ displayValue }) };
});

const describeCall = (name: string, input: Record<string, unknown>, fileName: string | null = null) =>
  renderHook(() => useAssistantApprovalCallViewModel({ call: { id: 'c', name, input, needsApproval: true }, toolLabel: name, fileName })).result;

describe('o pedido de aprovação, campo a campo (#160)', () => {
  beforeEach(() => {
    mocks.getById.mockReset().mockResolvedValue({ id: 'p1', nome: '1042', prazo: '10/12' });
    mocks.subscribeToMyOpenTasks.mockReset().mockReturnValue(() => undefined);
  });

  it('a alteração mostra o registro pelo nome, o valor de hoje e o novo', async () => {
    const result = describeCall('update_record', { collection: 'pedidos', id: 'p1', data: { prazo: '20/12', nome: '1042', novo: 'x' } });
    await waitFor(() => expect(result.current.target).toBe('Pedido · 1042'));
    expect(result.current.rows).toEqual([
      { key: 'nome', label: 'Nome', before: null, after: '1042', unchanged: true },
      { key: 'prazo', label: 'Prazo', before: '10/12', after: '20/12', unchanged: false },
      // O que tela nenhuma declara é gravado do mesmo jeito: aparece pela chave.
      expect.objectContaining({ key: 'novo', label: 'novo', after: 'x' }),
    ]);
    expect(result.current.rawOpen).toBe(false);
    expect(mocks.getById).toHaveBeenCalledWith('t1', 'pedidos', 'p1');
  });

  it('o campo que a tela esconde aparece: a gravação é dele também', async () => {
    const result = describeCall('create_record', { collection: 'pedidos', data: { interno: 'sim' } });
    expect(result.current.rows).toEqual([{ key: 'interno', label: 'Interno', before: null, after: 'sim', unchanged: false }]);
    expect(result.current.target).toBe('Pedido');
    expect(mocks.getById).not.toHaveBeenCalled();
  });

  it('sem conseguir ler o registro, mostra o que será gravado e avisa', async () => {
    mocks.getById.mockRejectedValue(new Error('permission-denied'));
    const result = describeCall('update_record', { collection: 'pedidos', id: 'p1', data: { prazo: '20/12' } });
    await waitFor(() => expect(result.current.note).not.toBeNull());
    expect(result.current.rows).toEqual([expect.objectContaining({ before: null, after: '20/12' })]);
  });

  it('a exclusão avisa que não tem volta', async () => {
    const result = describeCall('delete_record', { collection: 'pedidos', id: 'p1' });
    await waitFor(() => expect(result.current.target).toBe('Pedido · 1042'));
    expect(result.current.dangerous).toBe(true);
    expect(result.current.rows).toEqual([]);
  });

  it('a ação aparece pelo nome, com o registro e os parâmetros pelo rótulo', async () => {
    const result = describeCall('run_action', { action: 'a1', collection: 'pedidos', recordId: 'p1', params: { motivo: 'pago' } });
    expect(result.current.target).toBe('Concluir');
    await waitFor(() => expect(result.current.on).toBe('Pedido · 1042'));
    expect(result.current.rows).toEqual([{ key: 'motivo', label: 'Motivo', before: null, after: 'pago', unchanged: false }]);
  });

  it('o anexo diz em que registro, qual arquivo e de que tipo (#162)', async () => {
    const result = describeCall('attach_document', {
      collection: 'pedidos', recordId: 'p1', uploadId: 'u1', fileName: 'comprovante.jpg', type: 'acme_receipt', description: 'pago',
    }, 'IMG_1.jpg');
    await waitFor(() => expect(result.current.target).toBe('Pedido · 1042'));
    expect(result.current.rows.map(({ key, before, after }) => [key, before, after])).toEqual([
      ['file', 'IMG_1.jpg', 'comprovante.jpg'],
      ['type', null, 'Comprovante'],
      ['description', null, 'pago'],
    ]);
    expect(result.current.rawOpen).toBe(false);
  });

  it('o que não sabe descrever nasce com o conteúdo exato aberto', () => {
    const result = describeCall('save_document_template', { name: 'Recibo' });
    expect(result.current.target).toBeNull();
    expect(result.current.rawOpen).toBe(true);
    expect(result.current.raw).toContain('Recibo');
  });

  it('a decisão de uma tarefa mostra a tarefa e o desfecho pelo rótulo', async () => {
    mocks.subscribeToMyOpenTasks.mockImplementation((_tenant: string, _user: string, onUpdate: (tasks: unknown[]) => void) => {
      void Promise.resolve().then(() => onUpdate([{ id: 'k1', title: 'Aprovar compra', outcomes: [{ key: 'approved', label: 'Aprovada' }] }]));
      return () => undefined;
    });
    const result = describeCall('complete_task', { taskId: 'k1', outcome: 'approved', comment: 'ok' });
    await waitFor(() => expect(result.current.target).toBe('Aprovar compra'));
    expect(result.current.rows.map((row) => row.after)).toEqual(['Aprovada', 'ok']);
  });
});

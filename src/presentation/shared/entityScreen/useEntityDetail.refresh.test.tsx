// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { EntityDetailConfig } from './useEntityDetail';
import type { EntityDocument } from './types';

type Registro = { id: string };

// Os retornos dos hooks são ESTÁVEIS: um objeto novo a cada render reabriria o carregamento do registro
// em laço, e a contagem de leituras — que é o que se mede aqui — deixaria de dizer alguma coisa.
const h = vi.hoisted(() => {
  const noop = (): void => {};
  const vazio: never[] = [];
  const texto = (chave: string): string => chave;
  const servidor: Record<string, { id: string; name: string }[]> = {};
  const fluxo = { comandos: ['refresh'] as string[], resultado: null as Record<string, unknown> | null };
  const avisos: string[] = [];
  const acao = { id: 'a1', key: 'pdf', title: 'PDF', icon: '', danger: false, enabled: true, workflowId: 'w' };
  const tela = { id: 's1', viewActionIds: ['a1'] };
  return {
    noop, vazio, texto, servidor, fluxo, avisos,
    workspace: { openTab: noop, closeTab: noop, setTabTitle: noop, activePanelId: 'p' },
    notification: { notify: (mensagem: string) => { avisos.push(mensagem); } },
    tenant: { currentTenant: { id: 't1' } },
    dialog: { open: noop },
    screens: { getDefinition: () => tela },
    authorization: { can: () => true, effectivePermissions: vazio },
    records: { updateRecord: noop },
    lookups: { getOptions: () => vazio, addOption: noop, removeOption: noop },
    actions: {
      actions: [acao],
      getActionsByIds: () => [acao],
      runAction: async ({ recordId }: { recordId: string }) => {
        servidor[recordId] = [...(servidor[recordId] ?? []), { id: 'd1', name: 'gerado.pdf' }];
        return {
          error: null,
          outcome: { result: fluxo.resultado, status: { code: 'SUCCESS', message: '' }, commands: fluxo.comandos },
        };
      },
    },
    liberada: () => null,
    lock: { status: undefined },
    chrome: {},
    prompt: { request: () => false, loading: false },
    referencias: {},
  };
});

vi.mock('../../../stores/useWorkspace', () => ({ useWorkspace: () => h.workspace }));
vi.mock('../../../stores/useNotification', () => ({ useNotification: () => h.notification }));
vi.mock('../../../stores/useTenant', () => ({ useTenant: () => h.tenant }));
vi.mock('../../../stores/useRecordDialog', () => ({ useRecordDialog: () => h.dialog }));
vi.mock('../../../stores/useScreenDefinitions', () => ({ useScreenDefinitions: () => h.screens }));
vi.mock('../../../stores/useAuthorization', () => ({ useAuthorization: () => h.authorization }));
vi.mock('../../../stores/useRecords', () => ({ useRecords: () => h.records }));
vi.mock('../../../stores/useLookups', () => ({ useLookups: () => h.lookups }));
vi.mock('../../../stores/useActions', () => ({ useActions: () => h.actions }));
vi.mock('../recordActions/useRecordActions', () => ({ useRecordActions: () => h.vazio }));
vi.mock('../recordActions/useActionRunGate', () => ({ useActionRunGate: () => h.liberada }));
vi.mock('./useRecordLockState', () => ({ useRecordLockState: () => h.lock }));
vi.mock('./useRecordSurfaceTabs', () => ({ useRecordSurfaceTabs: () => h.vazio }));
vi.mock('./useEntityDetailChrome', () => ({ useEntityDetailChrome: () => h.chrome }));
vi.mock('./useActionParameterPrompt', () => ({ useActionParameterPrompt: () => h.prompt }));
vi.mock('../useExprViewer', () => ({ useExprViewer: () => null }));
vi.mock('../useActionReferences', () => ({ useActionReferences: () => h.referencias }));
vi.mock('../i18n/useT', () => ({ useT: () => h.texto, useLabel: () => h.texto }));

const { useEntityDetail } = await import('./useEntityDetail');

const abrir = async (recordId: string, { readOnly = false } = {}) => {
  const registro: Registro = { id: recordId };
  const valores = {};
  const lerDocumentos = vi.fn(async () => (h.servidor[recordId] ?? []) as EntityDocument[]);
  const lerRegistro = vi.fn(async () => registro);
  const gravar = vi.fn(async () => {});
  const config: EntityDetailConfig<Registro> = {
    tabKey: recordId,
    entityKey: 'acme_register',
    parse: () => ({ isNew: false, recordId, cloneSourceId: null }),
    findInStore: () => null,
    getById: lerRegistro,
    recordToValues: () => valores,
    resolveTabTitle: () => null,
    resolveTitleFromValues: () => '',
    validate: () => null,
    create: async () => ({ id: recordId, title: '' }),
    update: gravar,
    readOnly,
    messages: { created: '', updated: '', error: '' },
    deepLinkKey: h.texto,
    cloneKey: h.texto,
    notesPort: { get: async () => [], add: vi.fn(), remove: vi.fn() },
    documentsPort: { get: lerDocumentos, upload: vi.fn(), add: vi.fn(), remove: vi.fn() },
    hasNotes: false,
    hasDocuments: true,
  };
  const { result } = renderHook(() => useEntityDetail(config));
  await waitFor(() => expect(result.current.docsController.docsLoading).toBe(false));
  await waitFor(() => expect(lerDocumentos).toHaveBeenCalledTimes(1));
  lerRegistro.mockClear();
  return { result, lerDocumentos, lerRegistro, gravar };
};

const executarAcao = async (aberto: Awaited<ReturnType<typeof abrir>>): Promise<void> => {
  await act(async () => { aberto.result.current.screenActions.buttons[0].onClick(); });
  await waitFor(() => expect(aberto.result.current.screenActions.runningActionId).toBeNull());
};

beforeEach(() => {
  for (const recordId of Object.keys(h.servidor)) delete h.servidor[recordId];
  h.fluxo.comandos = ['refresh'];
  h.fluxo.resultado = null;
  h.avisos.length = 0;
});

/**
 * O fluxo de uma ação pode anexar um arquivo ao registro aberto. O `refresh` relia só o registro, e o
 * documento ficava invisível até fechar e reabrir a aba (#149).
 */
describe('refresh devolvido por uma ação do registro', () => {
  it('a aba Documentos mostra o arquivo que o fluxo anexou', async () => {
    const aberto = await abrir('r1');
    expect(aberto.result.current.docsController.documents).toEqual([]);

    await executarAcao(aberto);

    await waitFor(() => (
      expect(aberto.result.current.docsController.documents.map((doc) => doc.name)).toEqual(['gerado.pdf'])
    ));
    expect(aberto.lerDocumentos).toHaveBeenCalledTimes(2);
    expect(aberto.lerRegistro).toHaveBeenCalledTimes(1);
  });

  it('não relê os documentos dos outros registros abertos', async () => {
    const outro = await abrir('r2');
    const aberto = await abrir('r1');

    await executarAcao(aberto);

    await waitFor(() => expect(aberto.lerDocumentos).toHaveBeenCalledTimes(2));
    expect(outro.lerDocumentos).toHaveBeenCalledTimes(1);
  });

  it('sem refresh na resposta, nada é relido', async () => {
    h.fluxo.comandos = [];
    const aberto = await abrir('r1');

    await executarAcao(aberto);

    expect(aberto.lerDocumentos).toHaveBeenCalledTimes(1);
    expect(aberto.lerRegistro).not.toHaveBeenCalled();
  });
});

/** No celular o registro não está assinado nem há formulário na tela (#158). */
describe('ação executada na leitura do celular', () => {
  it('relê o registro mesmo quando o fluxo não pede', async () => {
    h.fluxo.comandos = [];
    const aberto = await abrir('r1', { readOnly: true });
    await executarAcao(aberto);
    await waitFor(() => expect(aberto.lerRegistro).toHaveBeenCalledTimes(1));
    expect(h.avisos).not.toContain('mobile.action.needs-form');
  });

  it('a que preenche e grava, grava', async () => {
    h.fluxo.comandos = ['merge', 'save'];
    h.fluxo.resultado = { situacao: 'feita' };
    const aberto = await abrir('r1', { readOnly: true });
    await executarAcao(aberto);
    expect(aberto.gravar).toHaveBeenCalledWith('r1', { situacao: 'feita' });
    expect(h.avisos).not.toContain('mobile.action.needs-form');
  });

  it('a que só preenche não altera nada, e diz que termina na versão completa', async () => {
    h.fluxo.comandos = ['merge'];
    h.fluxo.resultado = { situacao: 'feita' };
    const aberto = await abrir('r1', { readOnly: true });
    await executarAcao(aberto);
    expect(aberto.gravar).not.toHaveBeenCalled();
    expect(aberto.result.current.values).toEqual({});
    expect(aberto.result.current.isDirty).toBe(false);
    expect(h.avisos).toContain('mobile.action.needs-form');
  });
});

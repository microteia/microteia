// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOpenConversation, saveOpenConversation } from '../../../../stores/assistantSession';
import { useAssistantPanelViewModel } from './AssistantPanel.viewmodel';

type Listener = (list: unknown[]) => void;
interface Turn { request: Record<string, unknown>; fail: (failure: Error) => void; chunk: (chunk: unknown) => void; end: () => void; signal: AbortSignal }
const io = vi.hoisted(() => ({
  conversations: null as Listener | null,
  messages: new Map<string, Listener>(),
  turns: [] as Turn[],
  skills: [] as { command: string; description: string }[] | null,
  stops: [] as { id: string; answer: () => void; fail: (failure: Error) => void }[],
}));
const di = vi.hoisted(() => ({
  assistantRepository: {
    subscribeConversations: (_t: string, _u: string, _l: number, onChange: Listener) => { io.conversations = onChange; return () => undefined; },
    subscribeMessages: (_t: string, id: string, _l: number, onChange: Listener) => { io.messages.set(id, onChange); return () => undefined; },
    sendTurn: (request: Record<string, unknown>, chunk: (chunk: unknown) => void, signal: AbortSignal) => new Promise((resolve, reject) => {
      io.turns.push({ request, fail: reject, chunk, signal, end: () => resolve(undefined) });
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
    uploadFile: async () => undefined,
    listSkills: async () => { if (io.skills === null) throw new Error('offline'); return io.skills; },
    stopTurn: (_t: string, id: string) => new Promise<void>((resolve, reject) => { io.stops.push({ id, answer: resolve, fail: reject }); }),
  },
}));
const stable = vi.hoisted(() => ({
  t: (key: string) => key,
  label: (value: string) => value,
  subscribeIntent: () => () => undefined,
  view: { view: null, label: '', dismiss: () => undefined },
}));
vi.mock('../../../../infrastructure/di/useDI', () => ({ useDI: () => di }));
vi.mock('../../../../stores/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }));
vi.mock('../../../../stores/useTenant', () => ({ useTenant: () => ({ currentTenant: { id: 't1' } }) }));
vi.mock('../../../../stores/useWorkspaceDock', () => ({ useWorkspaceDock: () => ({ subscribeIntent: stable.subscribeIntent }) }));
vi.mock('../../../../stores/useWorkspace', () => ({ useWorkspace: () => ({ openTab: () => undefined }) }));
vi.mock('../../../../stores/useWorkingContainer', () => ({ useWorkingContainer: () => ({ selectedId: null }) }));
vi.mock('../../../../stores/useAuthorization', () => ({ useAuthorization: () => ({ can: () => true }) }));
vi.mock('../../../shared/i18n/useT', () => ({ useT: () => stable.t, useLabel: () => stable.label }));
vi.mock('../../../shared/settings/useSettingValue', () => ({ useSettingValue: () => 'auto' }));
vi.mock('../useAssistantView', () => ({ useAssistantView: () => stable.view }));

const conversation = (id: string) => ({ id, ownerId: 'u1', title: `Conversa ${id}`, status: 'idle', pendingCalls: [] });
const said = { seq: 0, role: 'user', kind: 'message', parts: [{ type: 'text', text: 'Olá' }], createdAt: 1 };

describe('a conversa continua aberta depois de o app ser recarregado (#160)', () => {
  beforeEach(() => { window.localStorage.clear(); io.messages.clear(); });

  it('reabre a que estava aberta, sem passar pela tela de conversa nova', () => {
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    expect(result.current.opening).toBe(true);
    act(() => { io.conversations?.([conversation('c2'), conversation('c1')]); io.messages.get('c1')?.([said]); });
    expect(result.current).toMatchObject({ opening: false, title: 'Conversa c1' });
    expect(result.current.items).toHaveLength(1);
  });

  it('a resposta que ainda está sendo escrita no servidor é anunciada; a execução que morreu, não', () => {
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    const running = (leaseUntil: number) => [{ ...conversation('c1'), status: 'running', leaseUntil }];
    act(() => { io.conversations?.(running(Date.now() + 60_000)); io.messages.get('c1')?.([said]); });
    expect(result.current.showThinking).toBe(true);
    act(() => io.conversations?.([conversation('c1')]));
    expect(result.current.showThinking).toBe(false);
    act(() => io.conversations?.(running(Date.now() - 1)));
    expect(result.current.showThinking).toBe(false);
  });

  it('a apagada em outro aparelho dá lugar à conversa nova, e é esquecida', () => {
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => io.conversations?.([conversation('c2')]));
    expect(result.current).toMatchObject({ opening: false, hasConversation: false });
    expect(loadOpenConversation('u1:t1', Date.now())).toBeNull();
  });

  it('escolher guarda a escolhida; começar outra a esquece', () => {
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => io.conversations?.([conversation('c1')]));
    act(() => result.current.selectConversation('c1'));
    expect(loadOpenConversation('u1:t1', Date.now())).toBe('c1');
    act(() => result.current.newConversation());
    expect(loadOpenConversation('u1:t1', Date.now())).toBeNull();
  });
});

describe('arquivos na pergunta (#162)', () => {
  beforeEach(() => { window.localStorage.clear(); io.messages.clear(); io.turns = []; });
  const settle = (action: () => void) => act(async () => { action(); });
  const photo = () => new File(['x'], 'nota.pdf', { type: 'application/pdf' });

  it('a pergunta leva só o id, e pode ser só o arquivo', async () => {
    const { result } = renderHook(() => useAssistantPanelViewModel());
    await settle(() => result.current.files.add([photo()]));
    const { uploadId } = result.current.files.files[0];
    act(() => result.current.send(''));
    expect(io.turns[0].request).toMatchObject({ files: [uploadId] });
    expect(io.turns[0].request).not.toHaveProperty('message');
    expect(result.current.files.files).toEqual([]);
    expect(result.current.items).toMatchObject([{ kind: 'user', text: '', files: [{ name: 'nota.pdf' }] }]);
  });

  it('a pergunta que o servidor não aceitou devolve o arquivo ao campo; a aceita, não', async () => {
    const { result } = renderHook(() => useAssistantPanelViewModel());
    await settle(() => result.current.files.add([photo()]));
    act(() => result.current.send('anexe'));
    await settle(() => io.turns[0].fail(new Error('@core.assistant/error.busy')));
    expect(result.current.files.files).toMatchObject([{ name: 'nota.pdf', status: 'ready' }]);
    expect(result.current.items).toMatchObject([{ text: 'anexe', files: [] }]);

    act(() => result.current.send('anexe'));
    await settle(() => io.turns[1].chunk({ t: 'start', conversationId: 'c9' }));
    await settle(() => io.turns[1].fail(new Error('caiu')));
    expect(result.current.files.files).toEqual([]);
  });

  it('onde o assistente grava sozinho, a aprovação diz que é por causa do arquivo', () => {
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    const pendingCalls = [{ id: 'k', name: 'attach_document', input: { uploadId: 'up1' }, needsApproval: true }];
    const sent = { ...said, parts: [{ type: 'file', uploadId: 'up1', name: 'nota.jpg', contentType: 'image/jpeg', size: 1 }] };
    act(() => {
      io.conversations?.([{ ...conversation('c1'), status: 'awaiting-approval', pendingCalls, hasFiles: true }]);
      io.messages.get('c1')?.([sent]);
    });
    expect(result.current).toMatchObject({ approvalForced: true, approvals: [{ fileName: 'nota.jpg' }] });
    act(() => io.conversations?.([{ ...conversation('c1'), status: 'awaiting-approval', pendingCalls }]));
    expect(result.current.approvalForced).toBe(false);
  });
});

describe('parar a resposta (#161)', () => {
  beforeEach(() => { window.localStorage.clear(); io.messages.clear(); io.turns = []; io.stops = []; });
  const settle = (action: () => void) => act(async () => { action(); });

  it('o pedido espera o servidor tomar a conversa, e a próxima pergunta espera o pedido', async () => {
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => result.current.send('escreva'));
    act(() => result.current.stop());
    expect(result.current).toMatchObject({ answering: true, stopping: true });
    expect(io.stops).toHaveLength(0);

    await settle(() => io.turns[0].chunk({ t: 'start', conversationId: 'c9' }));
    expect(io.stops.map(({ id }) => id)).toEqual(['c9']);
    expect(result.current.stopping).toBe(true);

    await settle(() => io.turns[0].end());
    expect(result.current.answering).toBe(true);
    await settle(() => io.stops[0].answer());
    expect(result.current).toMatchObject({ answering: false, stopping: false });
  });

  it('a falha do pedido é dita, a resposta segue, e dá para pedir de novo', async () => {
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => result.current.send('escreva'));
    await settle(() => io.turns[0].chunk({ t: 'start', conversationId: 'c9' }));
    act(() => result.current.stop());
    act(() => result.current.stop());
    expect(io.stops).toHaveLength(1);
    await settle(() => io.stops[0].fail(new Error('offline')));
    expect(result.current).toMatchObject({ answering: true, stopping: false, error: 'panel.action-failed' });
    expect(io.turns[0].signal.aborted).toBe(false);
    act(() => result.current.stop());
    expect(io.stops).toHaveLength(2);
  });

  it('a conexão que não terminou é largada quando o servidor já soltou a conversa', async () => {
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => result.current.send('escreva'));
    await settle(() => io.turns[0].chunk({ t: 'start', conversationId: 'c9' }));
    act(() => io.conversations?.([{ ...conversation('c9'), status: 'running', leaseUntil: Date.now() + 60_000 }]));
    act(() => result.current.stop());
    await settle(() => io.stops[0].answer());
    expect(io.turns[0].signal.aborted).toBe(false);
    await settle(() => io.conversations?.([conversation('c9')]));
    expect(io.turns[0].signal.aborted).toBe(true);
    expect(result.current).toMatchObject({ answering: false, error: null });
  });

  it('a resposta que ficou no servidor também se para, depois de recarregar', async () => {
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => io.conversations?.([{ ...conversation('c1'), status: 'running', leaseUntil: Date.now() + 60_000 }]));
    expect(result.current).toMatchObject({ busy: false, answering: true, stopping: false });
    act(() => result.current.stop());
    expect(io.stops.map(({ id }) => id)).toEqual(['c1']);
    expect(result.current.stopping).toBe(true);
    act(() => io.conversations?.([conversation('c1')]));
    expect(result.current).toMatchObject({ answering: false, stopping: false });
  });

  it('a execução que morreu não prende o campo: vencida a trava, dá para perguntar', () => {
    vi.useFakeTimers();
    saveOpenConversation('u1:t1', 'c1', Date.now());
    const { result } = renderHook(() => useAssistantPanelViewModel());
    act(() => io.conversations?.([{ ...conversation('c1'), status: 'running', leaseUntil: Date.now() + 60_000 }]));
    expect(result.current.answering).toBe(true);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(result.current.answering).toBe(false);
    vi.useRealTimers();
  });
});

describe('chamar uma skill com a barra (#174)', () => {
  beforeEach(() => { window.localStorage.clear(); io.messages.clear(); io.turns = []; io.skills = [{ command: 'triar-2', description: 'd' }]; });
  const settle = (action: () => void) => act(async () => { action(); });

  it('a que existe vira a pergunta, como foi escrita; a que não existe é dita, sem gastar uma chamada', async () => {
    const { result } = renderHook(() => useAssistantPanelViewModel());
    await settle(() => result.current.send('/outra'));
    expect(io.turns).toHaveLength(0);
    expect(result.current.notices).toEqual(['command.unknown']);
    await settle(() => result.current.send('/triar-2'));
    expect(io.turns[0].request).toMatchObject({ message: '/triar-2' });
    expect(result.current.commands.at(-1)).toEqual({ name: 'triar-2', description: 'd', completes: true });
  });

  it('com complemento, vai direto; sem conseguir a lista, a falha aparece', async () => {
    io.skills = null;
    const { result } = renderHook(() => useAssistantPanelViewModel());
    await settle(() => result.current.send('/triar-2'));
    expect(io.turns).toHaveLength(0);
    expect(result.current.error).toBe('panel.action-failed');
    act(() => result.current.send('/triar-2 só os de hoje'));
    expect(io.turns[0].request).toMatchObject({ message: '/triar-2 só os de hoje' });
  });
});

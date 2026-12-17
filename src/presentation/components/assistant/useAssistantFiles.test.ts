// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AssistantFileUpload, IAssistantRepository } from '../../../domain/repositories/IAssistantRepository';
import { ASSISTANT_FILE_MAX_BYTES, ASSISTANT_FILES_PER_QUESTION } from '../../../domain/schema/assistant/assistantFile';
import { useAssistantFiles } from './useAssistantFiles';

vi.mock('../../shared/i18n/useT', () => {
  const t = (key: string) => key;
  const label = (value: string) => value;
  return { useT: () => t, useLabel: () => label };
});
vi.mock('../../../infrastructure/device/reducePhoto', () => ({ reducePhoto: async (file: File) => file }));

interface Upload { file: AssistantFileUpload; progress: (fraction: number) => void; end: () => void; fail: (failure: Error) => void; signal: AbortSignal }
let uploads: Upload[] = [];
const discardFile = vi.fn(async () => undefined);
const repository = {
  uploadFile: (_t: string, _u: string, file: AssistantFileUpload, progress: (fraction: number) => void, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      uploads.push({ file, progress, signal, end: resolve, fail: reject });
      signal.addEventListener('abort', () => reject(new Error('canceled')));
    }),
  discardFile,
} as unknown as IAssistantRepository;

const notice = vi.fn();
const setup = () => renderHook(({ tenant }) => useAssistantFiles(repository, tenant, 'u1', notice), { initialProps: { tenant: 't1' } }).result;
const pdf = (name = 'a.pdf', content = 'x') => new File([content], name, { type: 'application/pdf' });
const settle = (action: () => void) => act(async () => { action(); });

describe('os arquivos da próxima pergunta (#162)', () => {
  beforeEach(() => { uploads = []; discardFile.mockClear(); notice.mockClear(); });

  it('sobe assim que é escolhido, mostra o andamento e sai com a pergunta', async () => {
    const result = setup();
    await settle(() => result.current.add([pdf()]));
    expect(result.current).toMatchObject({ uploading: true, files: [{ name: 'a.pdf', status: 'uploading', progress: 0 }] });
    await settle(() => uploads[0].progress(0.5));
    expect(result.current.files[0].progress).toBe(50);
    await settle(() => uploads[0].end());
    expect(result.current).toMatchObject({ uploading: false, files: [{ status: 'ready' }] });

    let sent: unknown;
    act(() => { sent = result.current.take(); });
    expect(sent).toEqual([{ type: 'file', uploadId: uploads[0].file.uploadId, name: 'a.pdf', contentType: 'application/pdf', size: 1 }]);
    expect(result.current.files).toEqual([]);
  });

  it('a falha é dita no arquivo, não vai com a pergunta e não some sozinha', async () => {
    const result = setup();
    await settle(() => result.current.add([pdf(), pdf('b.pdf')]));
    await settle(() => { uploads[0].fail(new Error('network')); uploads[1].end(); });
    expect(result.current.files.map(({ status, failure }) => [status, failure])).toEqual([['failed', 'file.failed'], ['ready', null]]);
    act(() => { expect(result.current.take().map((file) => file.name)).toEqual(['b.pdf']); });
    expect(result.current.files.map((file) => file.name)).toEqual(['a.pdf']);
  });

  it('o vazio e o grande demais nem sobem', async () => {
    const result = setup();
    const big = pdf('grande.pdf');
    Object.defineProperty(big, 'size', { value: ASSISTANT_FILE_MAX_BYTES });
    await settle(() => result.current.add([pdf('vazio.pdf', ''), big]));
    expect(uploads).toHaveLength(0);
    expect(result.current.files.map((file) => file.failure)).toEqual(['@core.assistant/file.empty', '@core.assistant/file.too-large']);
  });

  it('o que passa do teto não entra, e a pessoa é avisada', async () => {
    const result = setup();
    await settle(() => result.current.add(Array.from({ length: ASSISTANT_FILES_PER_QUESTION + 2 }, (_, index) => pdf(`${index}.pdf`))));
    expect(result.current.files).toHaveLength(ASSISTANT_FILES_PER_QUESTION);
    expect(result.current.room).toBe(0);
    expect(notice).toHaveBeenCalledTimes(1);
  });

  it('remover cancela o que está subindo e apaga o que já subiu', async () => {
    const result = setup();
    await settle(() => result.current.add([pdf(), pdf('b.pdf')]));
    await settle(() => uploads[1].end());
    const [first, second] = result.current.files;
    await settle(() => result.current.remove(first.uploadId));
    expect(uploads[0].signal.aborted).toBe(true);
    expect(discardFile).not.toHaveBeenCalled();
    await settle(() => result.current.remove(second.uploadId));
    expect(discardFile).toHaveBeenCalledWith('t1', 'u1', second.uploadId);
    expect(result.current.files).toEqual([]);
  });

  it('a pergunta recusada devolve os arquivos, e os de outro escritório não aparecem', async () => {
    const { result, rerender } = renderHook(({ tenant }) => useAssistantFiles(repository, tenant, 'u1', notice), { initialProps: { tenant: 't1' } });
    await settle(() => result.current.add([pdf()]));
    await settle(() => uploads[0].end());
    let sent: ReturnType<typeof result.current.take> = [];
    act(() => { sent = result.current.take(); });
    act(() => result.current.restore(sent));
    expect(result.current.files).toMatchObject([{ name: 'a.pdf', status: 'ready' }]);
    rerender({ tenant: 't2' });
    expect(result.current.files).toEqual([]);
  });
});

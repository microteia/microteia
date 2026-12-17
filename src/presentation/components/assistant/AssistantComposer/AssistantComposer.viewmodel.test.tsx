// @vitest-environment jsdom
import type React from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AssistantDraftFile, AssistantFilesController } from '../useAssistantFiles';
import { useAssistantComposerViewModel } from './AssistantComposer.viewmodel';

vi.mock('../../../shared/i18n/useT', () => {
  const t = (key: string) => key;
  return { useT: () => t };
});

const file = (status: AssistantDraftFile['status']): AssistantDraftFile =>
  ({ uploadId: status, name: 'a.pdf', contentType: 'application/pdf', size: 1, status, progress: 0, failure: null, previewUrl: null });

const setup = (list: AssistantDraftFile[]) => {
  const onSend = vi.fn();
  const add = vi.fn();
  const files = { files: list, uploading: list.some((one) => one.status === 'uploading'), room: 5 - list.length, add } as unknown as AssistantFilesController;
  const { result } = renderHook(() => useAssistantComposerViewModel({
    busy: false, stopping: false, placeholder: '', sendLabel: '', stopLabel: '', commands: [], files, onSend, onStop: () => undefined,
  }));
  return { result, onSend, add };
};

const clipboard = (files: File[], text: string) => {
  const preventDefault = vi.fn();
  const event = { preventDefault, clipboardData: { files, getData: () => text } } as unknown as React.ClipboardEvent<HTMLTextAreaElement>;
  return { event, preventDefault };
};

describe('o campo da pergunta com arquivos (#162)', () => {
  it('só o arquivo já é uma pergunta; o que ainda sobe a segura; o que falhou não conta', () => {
    expect(setup([]).result.current.canSend).toBe(false);
    expect(setup([file('failed')]).result.current.canSend).toBe(false);
    expect(setup([file('ready'), file('uploading')]).result.current.canSend).toBe(false);
    const { result, onSend } = setup([file('ready')]);
    act(() => result.current.submit());
    expect(onSend).toHaveBeenCalledWith('');
  });

  it('a imagem colada vira arquivo; a célula de planilha, que traz texto e imagem, continua texto', () => {
    const { result, add } = setup([]);
    const image = new File(['x'], 'image.png', { type: 'image/png' });
    const cell = clipboard([image], '42');
    act(() => result.current.paste(cell.event));
    expect(add).not.toHaveBeenCalled();
    expect(cell.preventDefault).not.toHaveBeenCalled();
    const shot = clipboard([image], '');
    act(() => result.current.paste(shot.event));
    expect(add).toHaveBeenCalledWith([image]);
    expect(shot.preventDefault).toHaveBeenCalled();
  });
});

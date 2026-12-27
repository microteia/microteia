// @vitest-environment jsdom
import type React from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AssistantDraftFile, AssistantFilesController } from '../useAssistantFiles';
import type { AssistantComposerCommand } from './AssistantComposer.viewmodel';
import { useAssistantComposerViewModel } from './AssistantComposer.viewmodel';

vi.mock('../../../shared/i18n/useT', () => {
  const t = (key: string) => key;
  return { useT: () => t };
});

const file = (status: AssistantDraftFile['status']): AssistantDraftFile =>
  ({ uploadId: status, name: 'a.pdf', contentType: 'application/pdf', size: 1, status, progress: 0, failure: null, previewUrl: null });

const setup = (list: AssistantDraftFile[], commands: AssistantComposerCommand[] = []) => {
  const onSend = vi.fn();
  const onCommandStarted = vi.fn();
  const add = vi.fn();
  const files = { files: list, uploading: list.some((one) => one.status === 'uploading'), room: 5 - list.length, add } as unknown as AssistantFilesController;
  const { result } = renderHook(() => useAssistantComposerViewModel({
    busy: false, stopping: false, placeholder: '', sendLabel: '', stopLabel: '', commands, onCommandStarted, files, onSend, onStop: () => undefined,
  }));
  return { result, onSend, add, onCommandStarted };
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

describe('as skills depois da barra (#174)', () => {
  const type = (value: string) => ({ target: { value } }) as React.ChangeEvent<HTMLTextAreaElement>;
  const enter = { key: 'Enter', nativeEvent: {}, preventDefault: () => undefined } as unknown as React.KeyboardEvent<HTMLTextAreaElement>;
  const commands = [
    { name: 'new', description: '' },
    { name: 'triar-2', description: '', completes: true },
    { name: 'personal/nota', description: '', completes: true },
  ];

  it('a barra pede a lista uma vez, e o nome acha também a que leva o dono na frente', () => {
    const { result, onCommandStarted } = setup([], commands);
    act(() => result.current.change(type('/')));
    act(() => result.current.change(type('/n')));
    expect(onCommandStarted).toHaveBeenCalledTimes(1);
    expect(result.current.suggestions.map(({ name }) => name)).toEqual(['new', 'personal/nota']);
    act(() => result.current.change(type('/triar-2')));
    expect(result.current.suggestions).toHaveLength(1);
  });

  it('escolher a skill preenche o campo para o complemento; o comando da tela roda na hora', () => {
    const { result, onSend } = setup([], commands);
    act(() => result.current.change(type('/tri')));
    act(() => result.current.keyDown(enter));
    expect(result.current.text).toBe('/triar-2 ');
    expect(onSend).not.toHaveBeenCalled();
    act(() => result.current.keyDown(enter));
    expect(onSend).toHaveBeenCalledWith('/triar-2');
    act(() => result.current.pick(commands[0]));
    expect(onSend).toHaveBeenLastCalledWith('/new');
  });
});

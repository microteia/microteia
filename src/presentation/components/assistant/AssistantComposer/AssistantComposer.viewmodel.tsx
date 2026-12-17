import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceDevice } from '../../../../stores/useWorkspaceDevice';
import { useT } from '../../../shared/i18n/useT';
import type { AssistantDraftFile, AssistantFilesController } from '../useAssistantFiles';

export interface AssistantComposerCommand {
  name: string;
  description: string;
}

export interface AssistantComposerProps {
  busy: boolean;
  /** O pedido de parar já foi, e a resposta ainda não terminou. */
  stopping: boolean;
  placeholder: string;
  sendLabel: string;
  stopLabel: string;
  commands: AssistantComposerCommand[];
  files: AssistantFilesController;
  onSend: (text: string) => void;
  onStop: () => void;
}

export interface AssistantComposerFile extends AssistantDraftFile {
  /** O que está acontecendo com ele, por escrito: no celular não há dica ao passar o mouse. */
  detail: string | null;
}

export interface AssistantComposerViewModel {
  phone: boolean;
  files: AssistantComposerFile[];
  canAddFile: boolean;
  attachFileInput: (element: HTMLInputElement | null) => void;
  attachCameraInput: (element: HTMLInputElement | null) => void;
  chooseFile: () => void;
  takePhoto: () => void;
  filesChosen: (event: React.ChangeEvent<HTMLInputElement>) => void;
  paste: (event: React.ClipboardEvent<HTMLTextAreaElement>) => void;
  text: string;
  /** Callback ref: o elemento fica num ref interno, lido só em efeito e em handler. */
  attachTextarea: (element: HTMLTextAreaElement | null) => void;
  suggestions: AssistantComposerCommand[];
  canSend: boolean;
  change: (event: React.ChangeEvent<HTMLTextAreaElement>) => void;
  keyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  submit: () => void;
  pick: (name: string) => void;
}

/** A altura máxima do campo, em pixels: daí em diante ele rola em vez de empurrar a conversa. */
const MAX_HEIGHT = 200;

export const useAssistantComposerViewModel = (props: AssistantComposerProps): AssistantComposerViewModel => {
  const { busy, commands, onSend } = props;
  const { files: chosen, uploading, room, add } = props.files;
  const phone = useWorkspaceDevice() === 'phone';
  const t = useT('core.assistant');
  const [text, setText] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const attachTextarea = useCallback((element: HTMLTextAreaElement | null) => {
    textareaRef.current = element;
  }, []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachFileInput = useCallback((element: HTMLInputElement | null) => { fileInputRef.current = element; }, []);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const attachCameraInput = useCallback((element: HTMLInputElement | null) => { cameraInputRef.current = element; }, []);
  const chooseFile = useCallback(() => fileInputRef.current?.click(), []);
  const takePhoto = useCallback(() => cameraInputRef.current?.click(), []);

  const filesChosen = useCallback((event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    // Escolher de novo o mesmo arquivo não muda o valor, e não avisaria ninguém.
    event.target.value = '';
    add(picked);
  }, [add]);

  const paste = useCallback((event: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = Array.from(event.clipboardData.files);
    // Uma célula de planilha vem como texto E como imagem, e o que a pessoa copiou é o texto.
    if (pasted.length === 0 || event.clipboardData.getData('text/plain')) return;
    event.preventDefault();
    add(pasted);
  }, [add]);

  const files = useMemo<AssistantComposerFile[]>(() => chosen.map((file) => ({
    ...file,
    detail: file.status === 'uploading' ? t('file.uploading', { percent: String(file.progress) }) : file.failure,
  })), [chosen, t]);

  // O campo cresce com o texto até o teto — medir é ler o DOM, então acontece em efeito.
  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`;
  }, [text]);

  // As sugestões aparecem enquanto o texto é só uma barra seguida do começo de um nome.
  const suggestions = useMemo(() => {
    const match = /^\/([a-z-]*)$/i.exec(text);
    if (!match) return [];
    const prefix = match[1].toLowerCase();
    return commands.filter((command) => command.name.startsWith(prefix));
  }, [text, commands]);

  const canSend = !busy && !uploading && (text.trim().length > 0 || chosen.some((file) => file.status === 'ready'));

  const submit = useCallback(() => {
    const value = text.trim();
    if (!canSend) return;
    onSend(value);
    setText('');
  }, [text, canSend, onSend]);

  const pick = useCallback((name: string) => {
    if (busy) return;
    onSend(`/${name}`);
    setText('');
    textareaRef.current?.focus();
  }, [busy, onSend]);

  const change = useCallback((event: React.ChangeEvent<HTMLTextAreaElement>) => setText(event.target.value), []);

  const keyDown = useCallback((event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (suggestions.length === 1 && text !== `/${suggestions[0].name}`) {
      pick(suggestions[0].name);
      return;
    }
    submit();
  }, [suggestions, text, pick, submit]);

  return {
    phone,
    files,
    canAddFile: room > 0,
    attachFileInput,
    attachCameraInput,
    chooseFile,
    takePhoto,
    filesChosen,
    paste,
    text,
    attachTextarea,
    suggestions,
    canSend,
    change,
    keyDown,
    submit,
    pick,
  };
};

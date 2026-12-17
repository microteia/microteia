import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { IAssistantRepository } from '../../../domain/repositories/IAssistantRepository';
import {
  ASSISTANT_FILE_MAX_BYTES,
  ASSISTANT_FILE_MAX_MB,
  ASSISTANT_FILES_PER_QUESTION,
  ASSISTANT_PHOTO_MAX_EDGE_PX,
} from '../../../domain/schema/assistant/assistantFile';
import type { AssistantFilePart } from '../../../domain/schema/assistant/assistantFile';
import { makeDiscardAssistantFileUseCase, makeUploadAssistantFileUseCase } from '../../../domain/usecases/assistant/AssistantUseCases';
import { errorParamsOf, LocalizedError } from '../../../domain/errors/LocalizedError';
import { reducePhoto } from '../../../infrastructure/device/reducePhoto';
import { useLabel, useT } from '../../shared/i18n/useT';

/** Um arquivo escolhido e ainda não mandado com uma pergunta. */
export interface AssistantDraftFile {
  uploadId: string;
  name: string;
  contentType: string;
  size: number;
  status: 'uploading' | 'ready' | 'failed';
  /** De 0 a 100. */
  progress: number;
  /** O motivo da falha, já no idioma de quem lê. */
  failure: string | null;
  /** A miniatura, quando é uma imagem que o navegador mostra. */
  previewUrl: string | null;
}

export interface AssistantFilesController {
  files: AssistantDraftFile[];
  uploading: boolean;
  /** Quantos ainda cabem na pergunta. */
  room: number;
  add: (chosen: File[]) => void;
  remove: (uploadId: string) => void;
  /** Os prontos, que saem daqui e vão com a pergunta. O que falhou fica, para a pessoa ver que não foi. */
  take: () => AssistantFilePart[];
  /** A pergunta não chegou a ser aceita: os arquivos dela voltam a esperar. */
  restore: (files: AssistantFilePart[]) => void;
}

const PREVIEWABLE = /^image\/(jpeg|png|gif|webp)$/;

type Item = AssistantDraftFile & { scope: string };

/** Os arquivos da próxima pergunta: cada um começa a subir assim que é escolhido, e a pergunta leva só o id. */
export const useAssistantFiles = (
  repository: IAssistantRepository,
  tenantId: string,
  userId: string,
  onNotice: (text: string) => void,
): AssistantFilesController => {
  const t = useT('core.assistant');
  const label = useLabel();
  const uc = useMemo(() => ({
    upload: makeUploadAssistantFileUseCase(repository),
    discard: makeDiscardAssistantFileUseCase(repository),
  }), [repository]);

  // O arquivo está na pasta do escritório em que foi escolhido, e não serve a outro.
  const scope = `${tenantId}/${userId}`;
  const [items, setItems] = useState<Item[]>([]);
  const files = useMemo(() => items.filter((item) => item.scope === scope), [items, scope]);
  const running = useRef(new Map<string, AbortController>());
  const previews = useRef(new Map<string, string>());

  useEffect(() => {
    const uploads = running.current;
    const urls = previews.current;
    return () => {
      uploads.forEach((controller) => controller.abort());
      uploads.clear();
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  const patch = useCallback((uploadId: string, change: Partial<Item>) => {
    setItems((current) => current.map((item) => (item.uploadId === uploadId ? { ...item, ...change } : item)));
  }, []);

  const start = useCallback(async (uploadId: string, chosen: File) => {
    const controller = new AbortController();
    running.current.set(uploadId, controller);
    const { signal } = controller;
    try {
      const file = await reducePhoto(chosen, ASSISTANT_PHOTO_MAX_EDGE_PX);
      if (signal.aborted) return;
      if (file.size === 0) throw new LocalizedError('@core.assistant/file.empty');
      // `>=`, como a regra do Storage: o que tem exatamente o teto também é recusado lá.
      if (file.size >= ASSISTANT_FILE_MAX_BYTES) {
        throw new LocalizedError('@core.assistant/file.too-large', { max: String(ASSISTANT_FILE_MAX_MB) });
      }
      const contentType = file.type || 'application/octet-stream';
      let previewUrl: string | null = null;
      if (PREVIEWABLE.test(contentType)) {
        previewUrl = URL.createObjectURL(file);
        previews.current.set(uploadId, previewUrl);
      }
      patch(uploadId, { name: file.name, contentType, size: file.size, previewUrl });
      await uc.upload.execute(
        tenantId,
        userId,
        { uploadId, name: file.name, contentType, content: file },
        (fraction) => patch(uploadId, { progress: Math.round(fraction * 100) }),
        signal,
      );
      patch(uploadId, { status: 'ready', progress: 100 });
    } catch (failure) {
      if (signal.aborted) return;
      const message = failure instanceof Error ? failure.message : '';
      patch(uploadId, {
        status: 'failed',
        failure: message.startsWith('@') ? label(message, errorParamsOf(failure)) : t('file.failed'),
      });
    } finally {
      running.current.delete(uploadId);
    }
  }, [uc, tenantId, userId, patch, label, t]);

  const room = Math.max(0, ASSISTANT_FILES_PER_QUESTION - files.length);

  const add = useCallback((chosen: File[]) => {
    if (!tenantId || !userId || chosen.length === 0) return;
    if (chosen.length > room) onNotice(t('file.too-many', { max: String(ASSISTANT_FILES_PER_QUESTION) }));
    const accepted = chosen.slice(0, room).map((file) => ({ file, uploadId: crypto.randomUUID() }));
    setItems((current) => [...current, ...accepted.map(({ file, uploadId }): Item => ({
      uploadId,
      scope,
      name: file.name,
      contentType: file.type,
      size: file.size,
      status: 'uploading',
      progress: 0,
      failure: null,
      previewUrl: null,
    }))]);
    accepted.forEach(({ file, uploadId }) => { void start(uploadId, file); });
  }, [tenantId, userId, scope, room, start, onNotice, t]);

  const forget = useCallback((uploadIds: readonly string[]) => {
    for (const uploadId of uploadIds) {
      const url = previews.current.get(uploadId);
      if (url) URL.revokeObjectURL(url);
      previews.current.delete(uploadId);
    }
    setItems((current) => current.filter((item) => !uploadIds.includes(item.uploadId)));
  }, []);

  const remove = useCallback((uploadId: string) => {
    running.current.get(uploadId)?.abort();
    const sent = files.find((file) => file.uploadId === uploadId)?.status === 'ready';
    forget([uploadId]);
    // Sem esperar nem avisar: se falhar, o prazo o apaga.
    if (sent) uc.discard.execute(tenantId, userId, uploadId).catch(() => undefined);
  }, [files, forget, uc, tenantId, userId]);

  const take = useCallback((): AssistantFilePart[] => {
    const ready = files.filter((file) => file.status === 'ready');
    forget(ready.map((file) => file.uploadId));
    return ready.map(({ uploadId, name, contentType, size }) => ({ type: 'file', uploadId, name, contentType, size }));
  }, [files, forget]);

  const restore = useCallback((sent: AssistantFilePart[]) => {
    setItems((current) => [
      ...sent.map(({ uploadId, name, contentType, size }): Item => ({
        uploadId, scope, name, contentType, size, status: 'ready', progress: 100, failure: null, previewUrl: null,
      })),
      ...current,
    ]);
  }, [scope]);

  return { files, uploading: files.some((file) => file.status === 'uploading'), room, add, remove, take, restore };
};

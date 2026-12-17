import { describe, expect, it } from 'vitest';
import { ASSISTANT_FILES_PER_QUESTION, assistantUploadPath, isAssistantUploadId, readAssistantFiles } from './assistantFile';
import { conversationWriteMode } from './assistantConversation';

const id = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

describe('os arquivos como vieram no pedido (#162)', () => {
  it('aceita a lista de ids, sem repetir; ausente é nenhum', () => {
    expect(readAssistantFiles(undefined)).toEqual([]);
    expect(readAssistantFiles([id(1), id(1), id(2)])).toEqual([id(1), id(2)]);
  });

  it('recusa o que não é id — que viraria um caminho no bucket — e a lista acima do teto', () => {
    for (const raw of ['x', [1], ['../outro/arquivo'], [`${id(1)}/..`], [id(1).toUpperCase().replace('0', 'G')]]) {
      expect(readAssistantFiles(raw)).toBeNull();
    }
    expect(readAssistantFiles(Array.from({ length: ASSISTANT_FILES_PER_QUESTION + 1 }, (_, index) => id(index)))).toBeNull();
    expect(isAssistantUploadId('a/b')).toBe(false);
  });

  it('o caminho começa na pasta da pessoa', () => {
    expect(assistantUploadPath('t1', 'u1', id(1))).toBe(`assistantUploads/t1/u1/${id(1)}`);
  });
});

describe('conversationWriteMode (#162)', () => {
  it('a conversa com arquivo sempre confirma; a desligada continua desligada', () => {
    expect(conversationWriteMode('auto', true)).toBe('confirm');
    expect(conversationWriteMode('auto', false)).toBe('auto');
    expect(conversationWriteMode('confirm', true)).toBe('confirm');
    expect(conversationWriteMode('off', true)).toBe('off');
  });
});

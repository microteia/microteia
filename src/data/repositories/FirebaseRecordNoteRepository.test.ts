import { beforeEach, describe, expect, it, vi } from 'vitest';

/** O Firestore de verdade recusa `undefined` em qualquer campo; o dublê aqui recusa igual. */
const added: Record<string, unknown>[] = [];

vi.mock('../../infrastructure/firebase/config', () => ({ db: {} }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  addDoc: async (_ref: unknown, data: Record<string, unknown>) => {
    const undefinedField = Object.entries(data).find(([, value]) => value === undefined);
    if (undefinedField) throw new Error(`Unsupported field value: undefined (found in field ${undefinedField[0]})`);
    added.push(data);
    return { id: 'n1' };
  },
  serverTimestamp: () => 'SERVER_TIME',
  Timestamp: class {},
}));

const { FirebaseRecordNoteRepository } = await import('./FirebaseRecordNoteRepository');

const note = { title: 'Ligação', text: 'Confirmou.', createdBy: 'u1', createdByName: 'U' };

describe('FirebaseRecordNoteRepository.addNote', () => {
  beforeEach(() => { added.length = 0; });

  it('quem não tem foto de perfil anota, e o campo ausente não vai ao banco', async () => {
    const created = await new FirebaseRecordNoteRepository().addNote('t1', 'bills', 'b1', {
      ...note,
      createdByPhotoUrl: undefined,
    });
    expect(created.id).toBe('n1');
    expect(added[0]).toEqual({ ...note, createdAt: 'SERVER_TIME' });
  });

  it('quem tem foto continua com ela na anotação', async () => {
    await new FirebaseRecordNoteRepository().addNote('t1', 'bills', 'b1', { ...note, createdByPhotoUrl: 'https://x/f.png' });
    expect(added[0]).toEqual({ ...note, createdByPhotoUrl: 'https://x/f.png', createdAt: 'SERVER_TIME' });
  });
});

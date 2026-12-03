import type { DocumentReference } from 'firebase-admin/firestore';

/** `ALREADY_EXISTS` do Firestore. */
const ALREADY_EXISTS = 6;

/**
 * Cria o documento só se ele ainda não existe, e diz se criou (#109). É o que torna uma reentrega de
 * gatilho segura: com um id derivado do `event.id`, a segunda entrega encontra o documento da primeira
 * e não grava outro — sem ela, a reentrega duplicava a linha da auditoria ou a execução da automação.
 */
export const createOnce = async (ref: DocumentReference, data: Record<string, unknown>): Promise<boolean> => {
  try {
    await ref.create(data);
    return true;
  } catch (error) {
    if ((error as { code?: unknown })?.code === ALREADY_EXISTS) return false;
    throw error;
  }
};

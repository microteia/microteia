import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp,
  setDoc,
  onSnapshot,
} from 'firebase/firestore';
import { SCRIPT_VERSION_CONTENT_KEYS } from '../../domain/schema/workflowVersion';
import { withContentOrigin } from './contentOrigin';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../infrastructure/firebase/config';
import type {
  IScriptRepository,
  RunScriptInput,
  RunScriptResult,
} from '../../domain/repositories/IScriptRepository';
import type { Script } from '../../domain/entities/Script';

import { LocalizedError } from '../../domain/errors/LocalizedError';
import { mapScriptDoc as mapScript } from '../mappers/artifactMappers';

const scriptsRef = (tenantId: string) => collection(db, 'tenants', tenantId, 'scripts');


export class FirebaseScriptRepository implements IScriptRepository {
  async runScript(input: RunScriptInput): Promise<RunScriptResult> {
    const call = httpsCallable<RunScriptInput, RunScriptResult>(functions, 'runScript');
    const result = await call(input);
    return result.data;
  }

  async getScripts(tenantId: string): Promise<Script[]> {
    const q = query(scriptsRef(tenantId), orderBy('name', 'asc'), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapScript(d.id, d.data(), tenantId));
  }

  subscribeToScripts(tenantId: string, onUpdate: (scripts: Script[]) => void): () => void {
    const q = query(scriptsRef(tenantId), orderBy('name', 'asc'), limit(500));
    return onSnapshot(
      q,
      (snap) => onUpdate(snap.docs.map((d) => mapScript(d.id, d.data(), tenantId))),
      (error) => console.error('[ScriptRepository] subscribeToScripts:', error.message),
    );
  }

  async getScriptById(tenantId: string, id: string): Promise<Script | null> {
    const snap = await getDoc(doc(scriptsRef(tenantId), id));
    if (!snap.exists()) return null;
    return mapScript(snap.id, snap.data(), tenantId);
  }

  async createScript(
    tenantId: string,
    data: Omit<Script, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>,
    id?: string,
  ): Promise<Script> {
    const payload = {
      ...withContentOrigin(data as Record<string, unknown>, SCRIPT_VERSION_CONTENT_KEYS),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    // Identificador escolhido: ver `FirebaseActionRepository.create`.
    if (id) {
      const ref = doc(scriptsRef(tenantId), id);
      if ((await getDoc(ref)).exists()) {
        throw new LocalizedError('@core.automation/artifact.id-taken.script', { id });
      }
      await setDoc(ref, payload);
      const snap = await getDoc(ref);
      return mapScript(id, snap.data() as Record<string, unknown>, tenantId);
    }

    const ref = await addDoc(scriptsRef(tenantId), payload);
    const snap = await getDoc(ref);
    return mapScript(ref.id, snap.data() as Record<string, unknown>, tenantId);
  }

  async updateScript(
    tenantId: string,
    id: string,
    data: Partial<Omit<Script, 'id' | 'tenantId' | 'createdAt'>>,
  ): Promise<void> {
    await updateDoc(doc(scriptsRef(tenantId), id), {
      ...withContentOrigin(data as Record<string, unknown>, SCRIPT_VERSION_CONTENT_KEYS),
      updatedAt: serverTimestamp(),
    });
  }

  async deleteScript(tenantId: string, id: string): Promise<void> {
    await deleteDoc(doc(scriptsRef(tenantId), id));
  }
}

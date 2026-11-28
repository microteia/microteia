import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '../../infrastructure/firebase/config';
import type {
  ActionDefinitionInput,
  IActionRepository,
  RunActionInput,
  RunActionResult,
} from '../../domain/repositories/IActionRepository';
import type { ActionDefinition, DeletionActor } from '../../domain/entities';
import { stampDeletionActor } from '../utils/stampDeletionActor';

import { LocalizedError } from '../../domain/errors/LocalizedError';
import { WORKFLOW_ACTION_TIMEOUT_CEILING_SECONDS } from '../../domain/schema/workflowBudget';
import { mapActionDoc as mapAction } from '../mappers/artifactMappers';

const actionsRef = (tenantId: string) => collection(db, 'tenants', tenantId, 'actions');


// O Firestore rejeita `undefined`, e um campo opcional ausente chega assim. Ausente some;
// para limpar um valor gravado, use `null`.
const stripUndefined = <T extends object>(data: T): T =>
  Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) as T;

export class FirebaseActionRepository implements IActionRepository {
  async getAll(tenantId: string): Promise<ActionDefinition[]> {
    const snap = await getDocs(query(actionsRef(tenantId), orderBy('order', 'asc')));
    return snap.docs.map((d) => mapAction(d.id, d.data(), tenantId));
  }

  subscribeToActions(tenantId: string, onUpdate: (actions: ActionDefinition[]) => void): () => void {
    return onSnapshot(query(actionsRef(tenantId), orderBy('order', 'asc')), (snap) => {
      onUpdate(snap.docs.map((d) => mapAction(d.id, d.data(), tenantId)));
    });
  }

  async getById(tenantId: string, actionId: string): Promise<ActionDefinition | null> {
    const snap = await getDoc(doc(actionsRef(tenantId), actionId));
    return snap.exists() ? mapAction(snap.id, snap.data(), tenantId) : null;
  }

  async create(tenantId: string, data: ActionDefinitionInput, id?: string): Promise<ActionDefinition> {
    const payload = {
      ...stripUndefined(data),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    // Identificador escolhido: o documento leva o nome, e a checagem prévia evita sobrescrever uma
    // ação existente — `setDoc` gravaria por cima sem avisar.
    if (id) {
      const ref = doc(actionsRef(tenantId), id);
      if ((await getDoc(ref)).exists()) {
        throw new LocalizedError('@core.automation/artifact.id-taken.action', { id });
      }
      await setDoc(ref, payload);
      const snap = await getDoc(ref);
      return mapAction(id, snap.data() as Record<string, unknown>, tenantId);
    }

    const ref = await addDoc(actionsRef(tenantId), payload);
    const snap = await getDoc(ref);
    return mapAction(ref.id, snap.data() as Record<string, unknown>, tenantId);
  }

  async update(tenantId: string, actionId: string, data: Partial<ActionDefinitionInput>): Promise<void> {
    const updatable = stripUndefined({ ...data });
    delete updatable.createdBy;
    await updateDoc(doc(actionsRef(tenantId), actionId), { ...updatable, updatedAt: serverTimestamp() });
  }

  async delete(tenantId: string, actionId: string, actor: DeletionActor): Promise<void> {
    const ref = doc(actionsRef(tenantId), actionId);
    await stampDeletionActor(ref, actor);
    await deleteDoc(ref);
  }

  async runAction(input: RunActionInput): Promise<RunActionResult> {
    // O SDK desiste em 70 s por padrão; o escritório pode dar ao botão até o teto da function
    // (`automation.budget.actionSeconds`). Sem isto, a tela acusaria falha de uma ação que terminou.
    const call = httpsCallable<RunActionInput, RunActionResult>(functions, 'runAction', {
      timeout: (WORKFLOW_ACTION_TIMEOUT_CEILING_SECONDS + 10) * 1000,
    });
    const response = await call(input);
    return response.data;
  }
}

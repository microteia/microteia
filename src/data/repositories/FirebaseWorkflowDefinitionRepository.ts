import {
  collection,
  doc,
  getDoc,
  getDocs,
  addDoc,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  orderBy,
  limit,
  serverTimestamp,
  onSnapshot,
} from 'firebase/firestore';
import { EDIT_ORIGIN, WORKFLOW_VERSION_CONTENT_KEYS } from '../../domain/schema/workflowVersion';
import { withContentOrigin as withOrigin } from './contentOrigin';
import type { WorkflowContentOrigin } from '../../domain/schema/workflowVersion';
import { db } from '../../infrastructure/firebase/config';
import { pruneUndefined } from '../utils/pruneUndefined';
import type { IWorkflowDefinitionRepository } from '../../domain/repositories/IWorkflowDefinitionRepository';
import type { WorkflowDefinition, WorkflowStep } from '../../domain/entities/Workflow';

import { LocalizedError } from '../../domain/errors/LocalizedError';
import { mapWorkflowDefinitionDoc as mapDefinition } from '../mappers/artifactMappers';

const withContentOrigin = <T extends Record<string, unknown>>(data: T): T =>
  withOrigin(data, WORKFLOW_VERSION_CONTENT_KEYS);


const definitionsRef = (tenantId: string) =>
  collection(db, 'tenants', tenantId, 'workflow_definitions');


export class FirebaseWorkflowDefinitionRepository implements IWorkflowDefinitionRepository {
  async getWorkflowDefinitions(tenantId: string): Promise<WorkflowDefinition[]> {
    const q = query(definitionsRef(tenantId), orderBy('name', 'asc'), limit(500));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapDefinition(d.id, d.data(), tenantId));
  }

  subscribeToWorkflowDefinitions(tenantId: string, onUpdate: (definitions: WorkflowDefinition[]) => void): () => void {
    const q = query(definitionsRef(tenantId), orderBy('name', 'asc'), limit(500));
    return onSnapshot(
      q,
      (snap) => onUpdate(snap.docs.map((d) => mapDefinition(d.id, d.data(), tenantId))),
      (error) => console.error('[WorkflowDefinitionRepository] subscribeToWorkflowDefinitions:', error.message),
    );
  }

  async getWorkflowDefinitionById(tenantId: string, id: string): Promise<WorkflowDefinition | null> {
    const snap = await getDoc(doc(definitionsRef(tenantId), id));
    if (!snap.exists()) return null;
    return mapDefinition(snap.id, snap.data(), tenantId);
  }

  async createWorkflowDefinition(
    tenantId: string,
    data: Omit<WorkflowDefinition, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>,
    id?: string,
  ): Promise<WorkflowDefinition> {
    const payload = {
      ...withContentOrigin(pruneUndefined(data)),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    // Identificador escolhido: o documento leva o nome, e a checagem prévia evita sobrescrever uma
    // automação existente — `setDoc` gravaria por cima sem avisar.
    if (id) {
      const ref = doc(definitionsRef(tenantId), id);
      if ((await getDoc(ref)).exists()) {
        throw new LocalizedError('@core.automation/artifact.id-taken.workflow', { id });
      }
      await setDoc(ref, payload);
      const snap = await getDoc(ref);
      return mapDefinition(id, snap.data() as Record<string, unknown>, tenantId);
    }

    const ref = await addDoc(definitionsRef(tenantId), payload);
    const snap = await getDoc(ref);
    return mapDefinition(ref.id, snap.data() as Record<string, unknown>, tenantId);
  }

  async updateWorkflowDefinition(
    tenantId: string,
    id: string,
    data: Partial<Omit<WorkflowDefinition, 'id' | 'tenantId' | 'createdAt'>>,
  ): Promise<void> {
    await updateDoc(doc(definitionsRef(tenantId), id), { ...withContentOrigin(pruneUndefined(data)), updatedAt: serverTimestamp() });
  }

  async updateWorkflowSteps(
    tenantId: string,
    id: string,
    steps: WorkflowStep[],
    origin: WorkflowContentOrigin = EDIT_ORIGIN,
  ): Promise<void> {
    await updateDoc(doc(definitionsRef(tenantId), id), {
      steps: pruneUndefined(steps),
      contentOrigin: origin,
      updatedAt: serverTimestamp(),
    });
  }

  async deleteWorkflowDefinition(tenantId: string, id: string): Promise<void> {
    await deleteDoc(doc(definitionsRef(tenantId), id));
  }
}

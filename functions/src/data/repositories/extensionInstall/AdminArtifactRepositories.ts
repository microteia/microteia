import { FieldValue, type DocumentReference, type Firestore } from 'firebase-admin/firestore';
import type { IScreenDefinitionRepository, ScreenDefinitionInput } from '../../../domain/repositories/IScreenDefinitionRepository';
import type { ActionDefinitionInput } from '../../../domain/repositories/IActionRepository';
import type { LookupDefinitionInput } from '../../../domain/repositories/ILookupDefinitionRepository';
import type { TagDefinitionInput } from '../../../domain/repositories/ITagDefinitionRepository';
import type { ReportDefinitionInput } from '../../../domain/repositories/IReportDefinitionRepository';
import type { ScriptArtifactRepository, WorkflowArtifactRepository } from '../../../domain/repositories/artifactPorts';
import type { ArtifactDeps } from '../../../domain/usecases/plugins/MarketplaceInstallUseCases';
import type {
  ActionDefinition,
  DeletionActor,
  LookupDefinition,
  LookupOption,
  ScreenDefinition,
  TagDefinition,
} from '../../../domain/entities';
import type { WorkflowDefinition, WorkflowStep } from '../../../domain/entities/Workflow';
import type { Script } from '../../../domain/entities/Script';
import type { ReportDefinition } from '../../../domain/entities/Report';
import type { ReportSpec } from '../../../domain/schema/report/reportSpec';
import {
  EDIT_ORIGIN,
  SCRIPT_VERSION_CONTENT_KEYS,
  WORKFLOW_VERSION_CONTENT_KEYS,
  type WorkflowContentOrigin,
} from '../../../domain/schema/workflowVersion';
import { isRestrictedReport, reportExtensionOwner } from '../../../domain/schema/report/reportDoor';
import { LocalizedError } from '../../../domain/errors/LocalizedError';
import { pruneUndefined } from '../../utils/pruneUndefined';
import { withContentOrigin } from '../contentOrigin';
import { mapScreenDefinition } from '../../mappers/screenDefinitionMapper';
import {
  mapActionDoc,
  mapLookupDefinitionDoc,
  mapLookupOptionDoc,
  mapReportDoc,
  mapScriptDoc,
  mapTagDefinitionDoc,
  mapWorkflowDefinitionDoc,
} from '../../mappers/artifactMappers';

/**
 * Os artefatos de um escritório, gravados pelo Admin SDK para a instalação no servidor (#59).
 *
 * Cada classe espelha o repositório do front que a tela usava — a mesma ordem de leitura, o mesmo
 * documento gravado, o mesmo mapeador na volta. A convergência decide pelo que lê e grava o que decidiu:
 * se um campo saísse diferente daqui, a mesma extensão instalada pela tela e pelo servidor deixaria dois
 * escritórios em estados diferentes. As regras do Firestore não valem para o Admin SDK; quem confere a
 * permissão é a callable, antes de chegar aqui.
 */

const stripUndefined = <T extends object>(data: T): T =>
  Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined)) as T;

/** A autoria da exclusão, no documento, antes de excluí-lo: é dela que a Auditoria tira quem apagou. */
const deleteStamped = async (ref: DocumentReference, actor: DeletionActor): Promise<void> => {
  await ref.update({ deletedBy: actor.uid, deletedByName: actor.name, deletedByPhotoURL: actor.photoURL });
  await ref.delete();
};

/** Criação com identificador escolhido: o id ocupado é recusa, nunca sobrescrita. */
const createDoc = async (
  collection: FirebaseFirestore.CollectionReference,
  payload: Record<string, unknown>,
  id: string | undefined,
  takenMessage: string,
): Promise<DocumentReference> => {
  if (!id) return collection.add(payload);
  const ref = collection.doc(id);
  if ((await ref.get()).exists) throw new LocalizedError(takenMessage, { id });
  await ref.set(payload);
  return ref;
};

class AdminScreenDefinitionRepository implements IScreenDefinitionRepository {
  constructor(private readonly db: Firestore) {}

  private ref(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/screenDefinitions`);
  }

  async getAll(tenantId: string): Promise<ScreenDefinition[]> {
    const snap = await this.ref(tenantId).orderBy('sidebarOrder', 'asc').get();
    return snap.docs.map((d) => mapScreenDefinition(d.id, d.data(), tenantId));
  }

  async upsert(tenantId: string, screenKey: string, input: ScreenDefinitionInput): Promise<ScreenDefinition> {
    const ref = this.ref(tenantId).doc(screenKey);
    const data = pruneUndefined(input);
    if ((await ref.get()).exists) {
      const updatable: Partial<ScreenDefinitionInput> = { ...data };
      delete updatable.createdBy;
      await ref.update({ ...updatable, updatedAt: FieldValue.serverTimestamp() });
    } else {
      await ref.set({ ...data, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    }
    const snap = await ref.get();
    return mapScreenDefinition(ref.id, snap.data() as Record<string, unknown>, tenantId);
  }

  async delete(tenantId: string, screenKey: string, actor: DeletionActor): Promise<void> {
    await deleteStamped(this.ref(tenantId).doc(screenKey), actor);
  }
}

class AdminWorkflowArtifactRepository implements WorkflowArtifactRepository {
  constructor(private readonly db: Firestore) {}

  private ref(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/workflow_definitions`);
  }

  async getWorkflowDefinitions(tenantId: string): Promise<WorkflowDefinition[]> {
    const snap = await this.ref(tenantId).orderBy('name', 'asc').limit(500).get();
    return snap.docs.map((d) => mapWorkflowDefinitionDoc(d.id, d.data(), tenantId));
  }

  async createWorkflowDefinition(
    tenantId: string,
    data: Omit<WorkflowDefinition, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>,
    id?: string,
  ): Promise<WorkflowDefinition> {
    const payload = {
      ...withContentOrigin(pruneUndefined(data) as Record<string, unknown>, WORKFLOW_VERSION_CONTENT_KEYS),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    const ref = await createDoc(this.ref(tenantId), payload, id, '@core.automation/artifact.id-taken.workflow');
    const snap = await ref.get();
    return mapWorkflowDefinitionDoc(ref.id, snap.data() as Record<string, unknown>, tenantId);
  }

  async updateWorkflowDefinition(
    tenantId: string,
    id: string,
    data: Partial<Omit<WorkflowDefinition, 'id' | 'tenantId' | 'createdAt'>>,
  ): Promise<void> {
    await this.ref(tenantId).doc(id).update({
      ...withContentOrigin(pruneUndefined(data) as Record<string, unknown>, WORKFLOW_VERSION_CONTENT_KEYS),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  async updateWorkflowSteps(
    tenantId: string,
    id: string,
    steps: WorkflowStep[],
    origin: WorkflowContentOrigin = EDIT_ORIGIN,
  ): Promise<void> {
    await this.ref(tenantId).doc(id).update({
      steps: pruneUndefined(steps),
      contentOrigin: origin,
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  async deleteWorkflowDefinition(tenantId: string, id: string): Promise<void> {
    await this.ref(tenantId).doc(id).delete();
  }
}

class AdminScriptArtifactRepository implements ScriptArtifactRepository {
  constructor(private readonly db: Firestore) {}

  private ref(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/scripts`);
  }

  async getScripts(tenantId: string): Promise<Script[]> {
    const snap = await this.ref(tenantId).orderBy('name', 'asc').limit(500).get();
    return snap.docs.map((d) => mapScriptDoc(d.id, d.data(), tenantId));
  }

  async createScript(
    tenantId: string,
    data: Omit<Script, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>,
    id?: string,
  ): Promise<Script> {
    const payload = {
      ...withContentOrigin(data as Record<string, unknown>, SCRIPT_VERSION_CONTENT_KEYS),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };
    const ref = await createDoc(this.ref(tenantId), payload, id, '@core.automation/artifact.id-taken.script');
    const snap = await ref.get();
    return mapScriptDoc(ref.id, snap.data() as Record<string, unknown>, tenantId);
  }

  async updateScript(tenantId: string, id: string, data: Partial<Omit<Script, 'id' | 'tenantId' | 'createdAt'>>): Promise<void> {
    await this.ref(tenantId).doc(id).update({
      ...withContentOrigin(data as Record<string, unknown>, SCRIPT_VERSION_CONTENT_KEYS),
      updatedAt: FieldValue.serverTimestamp(),
    });
  }

  async deleteScript(tenantId: string, id: string): Promise<void> {
    await this.ref(tenantId).doc(id).delete();
  }
}

/** Listas e etiquetas têm o mesmo documento: a coleção é o id, e o resto é a declaração. */
class AdminCollectionDeclarationRepository<T extends { collection: string }, Input extends { collection: string }> {
  constructor(
    private readonly db: Firestore,
    private readonly collectionName: 'lookupDefinitions' | 'tagDefinitions',
    private readonly map: (id: string, data: Record<string, unknown>) => T,
  ) {}

  private ref(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/${this.collectionName}`);
  }

  async getAll(tenantId: string): Promise<T[]> {
    const snap = await this.ref(tenantId).orderBy('label', 'asc').get();
    return snap.docs.map((d) => this.map(d.id, d.data()));
  }

  async upsert(tenantId: string, definition: Input): Promise<T> {
    const ref = this.ref(tenantId).doc(definition.collection);
    const { collection: _collection, ...data } = definition;
    void _collection;
    if ((await ref.get()).exists) {
      await ref.update({ ...data, updatedAt: FieldValue.serverTimestamp() });
    } else {
      await ref.set({ ...data, createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    }
    const snap = await ref.get();
    return this.map(ref.id, snap.data() as Record<string, unknown>);
  }

  async delete(tenantId: string, collection: string): Promise<void> {
    await this.ref(tenantId).doc(collection).delete();
  }
}

class AdminLookupRepository {
  constructor(private readonly db: Firestore) {}

  async getAll(tenantId: string, collection: string): Promise<LookupOption[]> {
    try {
      const snap = await this.db.collection(`tenants/${tenantId}/${collection}`).orderBy('label', 'asc').get();
      return snap.docs.map((d) => mapLookupOptionDoc(d.data()));
    } catch {
      return [];
    }
  }

  async create(tenantId: string, collection: string, option: LookupOption, createdBy: string): Promise<LookupOption> {
    await this.db.collection(`tenants/${tenantId}/${collection}`).add({
      key: option.key,
      label: option.label,
      ...(option.color ? { color: option.color } : {}),
      createdBy,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { key: option.key, label: option.label, color: option.color, isStatic: false };
  }
}

class AdminActionRepository {
  constructor(private readonly db: Firestore) {}

  private ref(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/actions`);
  }

  async getAll(tenantId: string): Promise<ActionDefinition[]> {
    const snap = await this.ref(tenantId).orderBy('order', 'asc').get();
    return snap.docs.map((d) => mapActionDoc(d.id, d.data(), tenantId));
  }

  async create(tenantId: string, data: ActionDefinitionInput, id?: string): Promise<ActionDefinition> {
    const payload = { ...stripUndefined(data), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
    const ref = await createDoc(this.ref(tenantId), payload, id, '@core.automation/artifact.id-taken.action');
    const snap = await ref.get();
    return mapActionDoc(ref.id, snap.data() as Record<string, unknown>, tenantId);
  }

  async update(tenantId: string, actionId: string, data: Partial<ActionDefinitionInput>): Promise<void> {
    const updatable = stripUndefined({ ...data });
    delete updatable.createdBy;
    await this.ref(tenantId).doc(actionId).update({ ...updatable, updatedAt: FieldValue.serverTimestamp() });
  }

  async delete(tenantId: string, actionId: string, actor: DeletionActor): Promise<void> {
    await deleteStamped(this.ref(tenantId).doc(actionId), actor);
  }
}

/** A mesma limpeza profunda do front: o `spec` de um relatório é um objeto aninhado. */
const stripUndefinedDeep = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map((item) => stripUndefinedDeep(item)) as T;
  if (value === null || typeof value !== 'object' || value instanceof Date) return value;
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, item]) => item !== undefined)
      .map(([key, item]) => [key, stripUndefinedDeep(item)]),
  ) as T;
};

class AdminReportRepository {
  constructor(private readonly db: Firestore) {}

  private ref(tenantId: string) {
    return this.db.collection(`tenants/${tenantId}/reports`);
  }

  async getAll(tenantId: string): Promise<ReportDefinition[]> {
    const snap = await this.ref(tenantId).orderBy('title', 'asc').get();
    return snap.docs.map((d) => mapReportDoc(d.id, d.data(), tenantId));
  }

  async create(tenantId: string, data: ReportDefinitionInput, id?: string): Promise<ReportDefinition> {
    const payload = { ...stripUndefinedDeep(data), createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
    const ref = await createDoc(this.ref(tenantId), payload, id, '@core.reports/artifact.id-taken');
    const snap = await ref.get();
    return mapReportDoc(ref.id, snap.data() as Record<string, unknown>, tenantId);
  }

  async update(tenantId: string, reportId: string, data: Partial<ReportDefinitionInput>): Promise<void> {
    const updatable = stripUndefinedDeep({ ...data }) as Partial<ReportDefinitionInput> & { vouch?: unknown };
    delete updatable.createdBy;
    delete updatable.vouch;
    await this.ref(tenantId).doc(reportId).update({ ...updatable, updatedAt: FieldValue.serverTimestamp() });
  }

  async delete(tenantId: string, reportId: string): Promise<void> {
    await this.ref(tenantId).doc(reportId).delete();
  }

  /**
   * O aval do relatório restrito de PACOTE (#33), como a callable `vouchReport` o dá: em transação, pela
   * extensão que responde por ele. Só o relatório de extensão passa por aqui — a instalação sempre o
   * grava com dono —, e quem chegou até a instalação já tem `extensions.manage`.
   */
  async vouch(tenantId: string, reportId: string): Promise<void> {
    const ref = this.ref(tenantId).doc(reportId);
    await this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(ref);
      const data = snapshot.data();
      const spec = data?.spec as ReportSpec | undefined;
      if (!snapshot.exists || !data || !spec) throw new LocalizedError('@core.reports/handler.not-found', { id: reportId });
      if (!isRestrictedReport({ ownerId: null, spec })) throw new LocalizedError('@core.reports/vouch.not-restricted');
      const extension = reportExtensionOwner(data);
      if (!extension) throw new LocalizedError('@core.reports/vouch.not-restricted');
      transaction.update(ref, { vouch: { by: `extension:${extension}`, at: FieldValue.serverTimestamp(), spec } });
    });
  }
}

export const adminArtifactDeps = (db: Firestore): ArtifactDeps => ({
  screenRepository: new AdminScreenDefinitionRepository(db),
  workflowRepository: new AdminWorkflowArtifactRepository(db),
  scriptRepository: new AdminScriptArtifactRepository(db),
  lookupDefinitionRepository: new AdminCollectionDeclarationRepository<LookupDefinition, LookupDefinitionInput>(
    db, 'lookupDefinitions', mapLookupDefinitionDoc,
  ),
  tagDefinitionRepository: new AdminCollectionDeclarationRepository<TagDefinition, TagDefinitionInput>(
    db, 'tagDefinitions', mapTagDefinitionDoc,
  ),
  lookupRepository: new AdminLookupRepository(db),
  actionRepository: new AdminActionRepository(db),
  reportRepository: new AdminReportRepository(db),
});

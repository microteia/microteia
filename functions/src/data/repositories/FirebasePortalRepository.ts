import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { FieldSurface } from '../../domain/entities/entitySchemas';
import type { DocumentData, Firestore, Query } from 'firebase-admin/firestore';
import type { Auth } from 'firebase-admin/auth';
import type {
  IPortalAccountService,
  IPortalInviteQuota,
  IPortalRepository,
  PortalActionDefinition,
  PortalDocumentProjection,
  PortalFieldOption,
  PortalProjection,
  PortalScreen,
  PortalUserGrant,
  PortalUserRecord,
  PortalReprojectionState,
  ProjectionPage,
  RecordPage,
  SharedRecordDocument,
} from '../../domain/repositories/IPortalRepository';
import {
  PORTAL_DOCUMENTS_SUBCOLLECTION,
  PORTAL_INVITE_RATES_COLLECTION,
  PORTAL_INVITES_COLLECTION,
  PORTAL_RECORDS_COLLECTION,
  PORTAL_REPROJECTIONS_COLLECTION,
  PORTAL_USERS_COLLECTION,
  asPortalDeclaration,
  portalUploadStagingPath,
} from '../../domain/schema/portal';
import { readPortalReprojectionState } from '../../domain/schema/portalReprojection';
import { asPortalVerifiedIdentity } from '../../domain/schema/portalIdentity';
import {
  portalSubjectRoleOf,
  readPortalSubjectRoles,
  withPortalSubjectRole,
  withoutPortalSubjectRoles,
} from '../../domain/schema/portalRole';
import { asFieldLookupBinding } from '../../domain/schema/portalFieldInput';
import type { FieldLookupBinding } from '../../domain/schema/fieldRules';
import { getBucket } from '../../infrastructure/firebase/initFirebase';
import { recordDocumentStoragePath } from '../../domain/services/recordDocumentHash';
import { recordDocumentLinkState } from '../../domain/services/recordDocumentLinks';
import { PORTAL_SETTINGS_DOC, asPortalHomeSettings, type PortalHomeSettings } from '../../domain/schema/portalExtensionPoints';
import { PORTAL_TEXTS_COLLECTION, asPortalTextOverride, type PortalTextOverride } from '../../domain/schema/portalText';

/**
 * Quantos textos editados o contexto do portal lê de uma vez. Só há documento para a referência que o
 * escritório editou — e só as dos nós `markdown` são citadas —, então o teto é guarda, não paginação.
 */
const PORTAL_TEXTS_READ_LIMIT = 200;

const SCREENS_TTL_MS = 30_000;
/** O teto do `array-contains-any` do Firestore. */
const ANY_CHUNK = 30;
const BATCH_LIMIT = 400;
/** Uma lista de opções é vocabulário, não registro: o teto só protege o contexto de uma coleção errada. */
const LOOKUP_OPTIONS_LIMIT = 500;

const asString = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const toOption = (option: DocumentData): PortalFieldOption => ({
  key: option.key as string,
  label: asString(option.label, option.key as string),
  ...(asString(option.color) ? { color: asString(option.color) } : {}),
});

const lookupBindingOf = (logic: unknown): { onChangeLookup?: FieldLookupBinding } => {
  const binding = asFieldLookupBinding((logic as DocumentData | null | undefined)?.onChangeLookup);
  return binding ? { onChangeLookup: binding } : {};
};

const toScreen = (id: string, data: DocumentData): PortalScreen => ({
  id,
  collection: asString(data.dataCollection) || id,
  titleFieldKey: asString(data.titleFieldKey) || null,
  titleSingular: asString(data.titleSingular, id),
  titlePlural: asString(data.titlePlural, id),
  titleNew: asString(data.titleNew) || null,
  icon: asString(data.icon),
  parentEntity: asString(data.parentEntity) || null,
  parentFieldKey: asString(data.parentFieldKey) || null,
  ...(data.lock !== undefined && data.lock !== null ? { lock: data.lock } : {}),
  ...(data.editWindow !== undefined && data.editWindow !== null ? { editWindow: data.editWindow } : {}),
  viewActionIds: asStrings(data.viewActionIds),
  portal: asPortalDeclaration(data.portal),
  ...(Array.isArray(data.listOrder) ? { listOrder: data.listOrder } : {}),
  fields: (Array.isArray(data.fields) ? data.fields as DocumentData[] : [])
    .filter((field) => typeof field?.key === 'string')
    .map((field) => ({
      key: field.key as string,
      label: asString(field.label, field.key as string),
      type: asString(field.type) || undefined,
      refEntity: asString(field.refEntity) || null,
      multi: field.multi === true,
      required: field.required === true,
      ...(field.defaultValue !== undefined ? { defaultValue: field.defaultValue } : {}),
      ...(Array.isArray(field.options)
        ? {
          options: (field.options as DocumentData[])
            .filter((option) => typeof option?.key === 'string')
            .map(toOption),
        }
        : {}),
      ...(asString(field.lookupCollection) ? { lookupCollection: asString(field.lookupCollection) } : {}),
      ...(field.optionsColored === true ? { optionsColored: true } : {}),
      ...(asString(field.mask) ? { mask: asString(field.mask) } : {}),
      ...lookupBindingOf(field.logic),
      ...(field.optionsFilter !== undefined && field.optionsFilter !== null ? { optionsFilter: field.optionsFilter } : {}),
      ...(Array.isArray(field.visibleIn) ? { visibleIn: (field.visibleIn as unknown[]).filter((one): one is FieldSurface => typeof one === 'string') as FieldSurface[] } : {}),
    })),
});

/** Os papéis gravados — e nada, quando não há: o convite sem papel lê exatamente como antes. */
const rolesOf = (value: unknown) => {
  const subjectRoles = readPortalSubjectRoles(value);
  return subjectRoles.length > 0 ? { subjectRoles } : {};
};

const asNullableString = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);

const toAction = (id: string, data: DocumentData): PortalActionDefinition => ({
  id,
  key: asString(data.key),
  title: asString(data.title, asString(data.key)),
  icon: asString(data.icon),
  workflowId: asNullableString(data.workflowId),
  command: asNullableString(data.command),
  promptParameters: data.promptParameters === true,
  enabled: data.enabled !== false,
  hiddenWhen: asNullableString(data.hiddenWhen),
  disabledWhen: asNullableString(data.disabledWhen),
  confirmMessage: asNullableString(data.confirmMessage),
  danger: data.danger === true,
});

const toProjection = (data: DocumentData): PortalProjection => ({
  collection: asString(data.collection),
  recordId: asString(data.recordId),
  screenId: asString(data.screenId),
  subjectKeys: asStrings(data.subjectKeys),
  audience: asStrings(data.audience),
  title: asString(data.title),
  data: (data.data as Record<string, unknown> | undefined) ?? {},
  labels: (data.labels as Record<string, string> | undefined) ?? {},
  parentKeys: asStrings(data.parentKeys),
  parentKey: asString(data.parentKey),
  editable: data.editable === true,
  portalOwner: asString(data.portalOwner) || null,
  ...(data.public === true ? { public: true as const } : {}),
});

const toSharedDocument = (id: string, data: DocumentData): SharedRecordDocument => ({
  id,
  name: asString(data.name),
  type: asString(data.type) || null,
  description: asString(data.description) || null,
  createdAt: data.createdAt ?? null,
  sha256: asString(data.sha256) || null,
  url: asString(data.url),
});

export class FirebasePortalRepository implements IPortalRepository {
  private readonly screens = new Map<string, { screens: PortalScreen[]; loadedAt: number; sequence: number }>();
  /**
   * A leitura das telas em andamento, por escritório (#108). Sem ela, 100 registros gravados juntos numa
   * instância recém-criada faziam 100 leituras de todas as telas ao mesmo tempo, e a projeção do portal
   * caía por memória. Quem aceita a cópia do TTL espera pela leitura em andamento; quem pede `fresh`
   * começa a sua, que passa a ser a que os outros esperam.
   */
  private readonly pendingScreens = new Map<string, Promise<PortalScreen[]>>();
  private screensSequence = 0;

  constructor(private readonly db: Firestore) {}

  private tenant(tenantId: string) {
    return this.db.collection('tenants').doc(tenantId);
  }

  private projections(tenantId: string) {
    return this.tenant(tenantId).collection(PORTAL_RECORDS_COLLECTION);
  }

  private reprojections(tenantId: string) {
    return this.tenant(tenantId).collection(PORTAL_REPROJECTIONS_COLLECTION);
  }

  private portalUsers(tenantId: string) {
    return this.tenant(tenantId).collection(PORTAL_USERS_COLLECTION);
  }

  async getHomeSettings(tenantId: string): Promise<PortalHomeSettings> {
    const snapshot = await this.tenant(tenantId).collection('settings').doc(PORTAL_SETTINGS_DOC).get();
    return asPortalHomeSettings(snapshot.data());
  }

  async listPortalTexts(tenantId: string): Promise<PortalTextOverride[]> {
    const snapshot = await this.tenant(tenantId).collection(PORTAL_TEXTS_COLLECTION).limit(PORTAL_TEXTS_READ_LIMIT).get();
    return snapshot.docs.flatMap((doc) => {
      const override = asPortalTextOverride(doc.data());
      return override ? [override] : [];
    });
  }

  async getScreens(tenantId: string, options?: { fresh?: boolean }): Promise<PortalScreen[]> {
    const cached = this.screens.get(tenantId);
    if (!options?.fresh && cached && Date.now() - cached.loadedAt < SCREENS_TTL_MS) return cached.screens;
    const pending = this.pendingScreens.get(tenantId);
    if (!options?.fresh && pending) return pending;

    const sequence = ++this.screensSequence;
    const load = this.tenant(tenantId).collection('screenDefinitions').get()
      .then((snapshot) => {
        const screens = snapshot.docs.map((doc) => toScreen(doc.id, doc.data()));
        const current = this.screens.get(tenantId);
        if (!current || current.sequence < sequence) this.screens.set(tenantId, { screens, loadedAt: Date.now(), sequence });
        return screens;
      })
      .finally(() => {
        if (this.pendingScreens.get(tenantId) === load) this.pendingScreens.delete(tenantId);
      });
    this.pendingScreens.set(tenantId, load);
    return load;
  }

  async getLookupOptions(tenantId: string, collection: string): Promise<PortalFieldOption[]> {
    const snapshot = await this.tenant(tenantId).collection(collection)
      .orderBy('label', 'asc')
      .limit(LOOKUP_OPTIONS_LIMIT)
      .get();
    return snapshot.docs
      .map((doc) => doc.data())
      .filter((data) => typeof data.key === 'string' && typeof data.label === 'string')
      .map(toOption);
  }

  async getRecord(tenantId: string, collection: string, recordId: string) {
    const snapshot = await this.tenant(tenantId).collection(collection).doc(recordId).get();
    return snapshot.exists ? snapshot.data() : undefined;
  }

  async getActions(tenantId: string, ids: readonly string[]): Promise<PortalActionDefinition[]> {
    if (ids.length === 0) return [];
    const snapshots = await this.db.getAll(...ids.map((id) => this.tenant(tenantId).collection('actions').doc(id)));
    return snapshots.filter((snapshot) => snapshot.exists).map((snapshot) => toAction(snapshot.id, snapshot.data() ?? {}));
  }

  async getRecordsReferencing(tenantId: string, collection: string, fieldKey: string, recordId: string, multi: boolean, limit?: number) {
    const query = this.tenant(tenantId).collection(collection).where(fieldKey, multi ? 'array-contains' : '==', recordId);
    const snapshot = await (limit === undefined ? query : query.limit(limit)).get();
    return snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() }));
  }

  async listRecords(tenantId: string, collection: string, after: string | null, pageSize: number): Promise<RecordPage> {
    let query: Query = this.tenant(tenantId).collection(collection).orderBy(FieldPath.documentId()).limit(pageSize);
    if (after) query = query.startAfter(after);
    const snapshot = await query.get();
    return {
      items: snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() })),
      next: snapshot.size === pageSize ? snapshot.docs[snapshot.size - 1].id : null,
    };
  }

  async audienceFor(tenantId: string, subjectKeys: string[]): Promise<string[]> {
    const audience = new Set<string>();
    for (let index = 0; index < subjectKeys.length; index += ANY_CHUNK) {
      const snapshot = await this.portalUsers(tenantId)
        .where('subjectKeys', 'array-contains-any', subjectKeys.slice(index, index + ANY_CHUNK))
        .get();
      snapshot.docs.forEach((doc) => audience.add(doc.id));
    }
    return [...audience].sort();
  }

  async getProjection(tenantId: string, projectionId: string): Promise<PortalProjection | null> {
    const snapshot = await this.projections(tenantId).doc(projectionId).get();
    return snapshot.exists ? toProjection(snapshot.data() ?? {}) : null;
  }

  async getStoredProjection(tenantId: string, projectionId: string) {
    const snapshot = await this.projections(tenantId).doc(projectionId).get();
    if (!snapshot.exists) return null;
    const stored: Record<string, unknown> = { ...snapshot.data() };
    delete stored.updatedAt;
    return { projection: toProjection(stored), stored };
  }

  async writeProjection(tenantId: string, projectionId: string, projection: PortalProjection): Promise<void> {
    await this.projections(tenantId).doc(projectionId).set({ ...projection, updatedAt: FieldValue.serverTimestamp() });
  }

  async deleteProjection(tenantId: string, projectionId: string): Promise<void> {
    const reference = this.projections(tenantId).doc(projectionId);
    await this.db.recursiveDelete(reference);
  }

  async clearDocumentProjections(tenantId: string, projectionId: string): Promise<void> {
    await this.db.recursiveDelete(this.projections(tenantId).doc(projectionId).collection(PORTAL_DOCUMENTS_SUBCOLLECTION));
  }

  private async page(query: Query, after: string | null, pageSize: number): Promise<ProjectionPage> {
    let ordered = query.orderBy(FieldPath.documentId()).limit(pageSize);
    if (after) ordered = ordered.startAfter(after);
    const snapshot = await ordered.get();
    return {
      items: snapshot.docs.map((doc) => ({
        id: doc.id,
        subjectKeys: asStrings(doc.get('subjectKeys')),
        audience: asStrings(doc.get('audience')),
      })),
      next: snapshot.size === pageSize ? snapshot.docs[snapshot.size - 1].id : null,
    };
  }

  projectionsForSubject(tenantId: string, subjectKey: string, after: string | null, pageSize: number) {
    return this.page(this.projections(tenantId).where('subjectKeys', 'array-contains', subjectKey), after, pageSize);
  }

  projectionsOfCollection(tenantId: string, collection: string, after: string | null, pageSize: number) {
    return this.page(this.projections(tenantId).where('collection', '==', collection), after, pageSize);
  }

  async countRecords(tenantId: string, collection: string): Promise<number> {
    const snapshot = await this.tenant(tenantId).collection(collection).count().get();
    return snapshot.data().count;
  }

  async countProjectionsOfCollection(tenantId: string, collection: string): Promise<number> {
    const snapshot = await this.projections(tenantId).where('collection', '==', collection).count().get();
    return snapshot.data().count;
  }

  async listReprojections(tenantId: string): Promise<Map<string, PortalReprojectionState>> {
    const snapshot = await this.reprojections(tenantId).get();
    return new Map(snapshot.docs.map((doc) => [doc.id, readPortalReprojectionState(doc.data())]));
  }

  async updateReprojection(
    tenantId: string,
    collection: string,
    mutate: (current: PortalReprojectionState | null) => PortalReprojectionState | null,
  ): Promise<PortalReprojectionState | null> {
    const reference = this.reprojections(tenantId).doc(collection);
    return this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      const next = mutate(snapshot.exists ? readPortalReprojectionState(snapshot.data() ?? {}) : null);
      if (next) transaction.set(reference, { ...next });
      return next;
    });
  }

  async updateReprojections(
    tenantId: string,
    mutate: (states: ReadonlyMap<string, PortalReprojectionState>) => Map<string, PortalReprojectionState>,
  ): Promise<Map<string, PortalReprojectionState>> {
    return this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(this.reprojections(tenantId));
      const changed = mutate(new Map(snapshot.docs.map((doc) => [doc.id, readPortalReprojectionState(doc.data())])));
      for (const [collection, state] of changed) transaction.set(this.reprojections(tenantId).doc(collection), { ...state });
      return changed;
    });
  }

  async setAudiences(tenantId: string, changes: Array<{ projectionId: string; audience: string[] }>): Promise<void> {
    for (let index = 0; index < changes.length; index += BATCH_LIMIT) {
      const batch = this.db.batch();
      for (const change of changes.slice(index, index + BATCH_LIMIT)) {
        batch.update(this.projections(tenantId).doc(change.projectionId), {
          audience: change.audience,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    }
  }

  async sharedDocuments(tenantId: string, collection: string, recordId: string): Promise<SharedRecordDocument[]> {
    const snapshot = await this.tenant(tenantId).collection(collection).doc(recordId)
      .collection('documents').where('portalShared', '==', true).get();
    return snapshot.docs
      .filter((doc) => !doc.get('deletedBy'))
      .map((doc) => toSharedDocument(doc.id, doc.data()));
  }

  async getRecordDocument(tenantId: string, collection: string, recordId: string, documentId: string) {
    const snapshot = await this.tenant(tenantId).collection(collection).doc(recordId)
      .collection('documents').doc(documentId).get();
    if (!snapshot.exists) return null;
    const data = snapshot.data() ?? {};
    return {
      ...toSharedDocument(snapshot.id, data),
      portalShared: data.portalShared === true && !data.deletedBy,
      storagePath: recordDocumentStoragePath({ tenantId, parent: collection, parentId: recordId }, data),
      link: recordDocumentLinkState(data),
    };
  }

  async getDocumentProjections(tenantId: string, projectionId: string): Promise<Map<string, PortalDocumentProjection>> {
    const snapshot = await this.projections(tenantId).doc(projectionId).collection(PORTAL_DOCUMENTS_SUBCOLLECTION).get();
    return new Map(snapshot.docs.map((doc) => [doc.id, {
      name: asString(doc.get('name')),
      type: asString(doc.get('type')) || null,
      description: asString(doc.get('description')) || null,
      createdAt: doc.get('createdAt') ?? null,
      sha256: asString(doc.get('sha256')) || null,
    }]));
  }

  async writeDocumentProjection(
    tenantId: string,
    projectionId: string,
    documentId: string,
    projection: PortalDocumentProjection,
  ): Promise<void> {
    await this.projections(tenantId).doc(projectionId)
      .collection(PORTAL_DOCUMENTS_SUBCOLLECTION).doc(documentId)
      .set({ ...projection, sharedAt: FieldValue.serverTimestamp() });
  }

  async deleteDocumentProjection(tenantId: string, projectionId: string, documentId: string): Promise<void> {
    await this.projections(tenantId).doc(projectionId)
      .collection(PORTAL_DOCUMENTS_SUBCOLLECTION).doc(documentId).delete();
  }

  async getPortalUser(tenantId: string, userId: string): Promise<PortalUserRecord | null> {
    const snapshot = await this.portalUsers(tenantId).doc(userId).get();
    if (!snapshot.exists) return null;
    const data = snapshot.data() ?? {};
    const identity = asPortalVerifiedIdentity(data.identity);
    return {
      userId: snapshot.id,
      email: asString(data.email),
      displayName: asString(data.displayName),
      subjectKeys: asStrings(data.subjectKeys),
      ...rolesOf(data.subjectRoles),
      ...(asString(data.locale) ? { locale: asString(data.locale) } : {}),
      ...(identity ? { identity } : {}),
      ...(data.suspended === true || data.organizationSuspended === true ? { suspended: true } : {}),
      ...(data.organizationSuspended === true ? { organizationSuspended: true } : {}),
      ...(data.addedAt instanceof Timestamp ? { addedAt: data.addedAt.toMillis() } : {}),
    };
  }

  async listPortalUsers(tenantId: string): Promise<PortalUserRecord[]> {
    const snapshot = await this.portalUsers(tenantId).get();
    return snapshot.docs.map((doc) => ({
      userId: doc.id,
      email: asString(doc.get('email')),
      displayName: asString(doc.get('displayName')),
      subjectKeys: asStrings(doc.get('subjectKeys')),
      ...rolesOf(doc.get('subjectRoles')),
    }));
  }

  async grantSubject(
    tenantId: string,
    grant: PortalUserGrant,
    subjectKey: string,
    role?: string,
  ): Promise<{ granted: boolean; roleChanged: boolean }> {
    const reference = this.portalUsers(tenantId).doc(grant.userId);
    return this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (snapshot.exists) {
        const roles = readPortalSubjectRoles(snapshot.get('subjectRoles'));
        const roleChanged = !!role && portalSubjectRoleOf(roles, subjectKey) !== role;
        transaction.update(reference, {
          subjectKeys: FieldValue.arrayUnion(subjectKey),
          ...(roleChanged && role ? { subjectRoles: withPortalSubjectRole(roles, subjectKey, role) } : {}),
          tenantName: grant.tenantName,
          ...(grant.locale ? { locale: grant.locale } : {}),
          updatedAt: FieldValue.serverTimestamp(),
        });
        return { granted: !asStrings(snapshot.get('subjectKeys')).includes(subjectKey), roleChanged };
      }
      transaction.set(reference, {
        userId: grant.userId,
        email: grant.email,
        displayName: grant.displayName,
        tenantId,
        tenantName: grant.tenantName,
        subjectKeys: [subjectKey],
        ...(role ? { subjectRoles: [{ subjectKey, role }] } : {}),
        invitedBy: grant.invitedBy,
        ...(grant.locale ? { locale: grant.locale } : {}),
        addedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return { granted: true, roleChanged: !!role };
    });
  }

  async revokeSubject(tenantId: string, userId: string, subjectKey: string | null): Promise<boolean> {
    const reference = this.portalUsers(tenantId).doc(userId);
    return this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      if (!snapshot.exists) return false;
      const current = asStrings(snapshot.get('subjectKeys'));
      const remaining = subjectKey === null ? [] : current.filter((key) => key !== subjectKey);
      if (subjectKey !== null && remaining.length === current.length) return false;
      if (remaining.length === 0) {
        transaction.delete(reference);
        return true;
      }
      const roles = readPortalSubjectRoles(snapshot.get('subjectRoles'));
      transaction.update(reference, {
        subjectKeys: remaining,
        ...(roles.length > 0 ? { subjectRoles: withoutPortalSubjectRoles(roles, subjectKey) } : {}),
        updatedAt: FieldValue.serverTimestamp(),
      });
      return true;
    });
  }

  async readStagedUpload(tenantId: string, userId: string, uploadId: string) {
    const file = getBucket().file(portalUploadStagingPath(tenantId, userId, uploadId));
    const [exists] = await file.exists();
    if (!exists) return null;
    const [[data], [metadata]] = await Promise.all([file.download(), file.getMetadata()]);
    return { data, contentType: typeof metadata.contentType === 'string' ? metadata.contentType : 'application/octet-stream' };
  }

  async deleteStagedUpload(tenantId: string, userId: string, uploadId: string): Promise<void> {
    await getBucket().file(portalUploadStagingPath(tenantId, userId, uploadId)).delete({ ignoreNotFound: true });
  }

  async markInvite(email: string, tenantId: string): Promise<void> {
    await this.db.collection(PORTAL_INVITES_COLLECTION).doc(email).set({
      tenantIds: FieldValue.arrayUnion(tenantId),
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }

  async hasInvite(email: string): Promise<boolean> {
    return (await this.db.collection(PORTAL_INVITES_COLLECTION).doc(email).get()).exists;
  }
}

export class FirebasePortalAccountService implements IPortalAccountService {
  constructor(private readonly auth: Auth) {}

  async findUserIdByEmail(email: string) {
    try {
      const user = await this.auth.getUserByEmail(email);
      return { userId: user.uid, displayName: user.displayName ?? null };
    } catch (error) {
      if ((error as { code?: string }).code === 'auth/user-not-found') return null;
      throw error;
    }
  }

  /**
   * Duas execuções que convidam o mesmo e-mail novo ao mesmo tempo: as duas não acham a conta, e a
   * segunda a criar recebe `email-already-exists`. A conta que a primeira criou serve à segunda — a
   * marca do convite já foi gravada pelas duas.
   */
  async createAccount(email: string): Promise<string> {
    try {
      return (await this.auth.createUser({ email, emailVerified: false })).uid;
    } catch (error) {
      if ((error as { code?: string }).code !== 'auth/email-already-exists') throw error;
      return (await this.auth.getUserByEmail(email)).uid;
    }
  }
}

/**
 * A contagem da hora corrente, num documento por escritório na raiz. A janela é a hora UTC: virou a
 * hora, a contagem recomeça na primeira reserva.
 */
export class FirebasePortalInviteQuota implements IPortalInviteQuota {
  constructor(private readonly db: Firestore) {}

  async consume(tenantId: string, limit: number, now: Date): Promise<boolean> {
    const reference = this.db.collection(PORTAL_INVITE_RATES_COLLECTION).doc(tenantId);
    const window = now.toISOString().slice(0, 13);
    return this.db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(reference);
      const count = snapshot.get('window') === window ? Number(snapshot.get('count') ?? 0) : 0;
      if (count >= limit) return false;
      transaction.set(reference, { window, count: count + 1, updatedAt: FieldValue.serverTimestamp() });
      return true;
    });
  }
}

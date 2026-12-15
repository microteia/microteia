import type { Firestore } from 'firebase-admin/firestore';
import type { IScreenDefinitionProvider } from '../../domain/repositories/IScreenDefinitionProvider';
import type { SchemaContext, SchemaScreen } from '../../domain/schema/pathResolver';
import { createSchemaContext } from '../../domain/schema/pathResolver';
import type { SchemaLookup } from '../../domain/schema/screenEntity';
import { readEditWindow } from '../../domain/schema/editWindow';
import { recordLockParentOf } from '../../domain/schema/recordLock';
import type { RecordLockSpec } from '../../domain/schema/recordLock';
import { readMemberVisibility } from '../../domain/schema/memberVisibility';
import { readListOrder } from '../../domain/schema/ui/listOrder';
import { readScreenRollups } from '../../domain/schema/rollupSpec';
import { asPortalDeclaration } from '../../domain/schema/portal';
import type { RecordKeySpec } from '../../domain/schema/recordKeys';
import type { FieldDefinition, FieldOrigin } from '../../domain/entities/entitySchemas';
import type { Contribution } from '../../domain/schema/plugin/contribution';
import type { FieldRulePreset } from '../../domain/schema/fieldRulePresets';
import {
  DATA_FIELD_RULE_PRESET_POINT,
  fieldRulePresetOf,
} from '../../domain/schema/dataExtensionPoints';
import type { SchemaIndex } from './schemaIndex';
import { saveSchemaIndex, usableSchemaIndex } from './schemaIndex';
import type { SchemaStamp } from './schemaRevision';
import { RevisionedTenantCache, SCHEMA_CACHE_TTL_MS, SCHEMA_REVISION_CHECK_MS } from './schemaRevision';

interface CacheEntry extends SchemaIndex {
  screens: SchemaScreen[];
}

/**
 * As chaves declaradas na tela, como estão gravadas. Só fica a entrada que tem a forma mínima que a
 * conta da chave lê — nome e lista de campos —: uma entrada estragada no documento não pode derrubar
 * a gravação de toda a coleção.
 */
const recordKeysOf = (value: unknown): RecordKeySpec[] | null => {
  if (!Array.isArray(value)) return null;
  const keys = value.filter((key): key is RecordKeySpec =>
    typeof key === 'object' && key !== null
    && typeof (key as RecordKeySpec).name === 'string'
    && Array.isArray((key as RecordKeySpec).fields)
    && (key as RecordKeySpec).fields.every((field) => typeof field === 'string'));
  return keys.length > 0 ? keys : null;
};

export class ScreenDefinitionCache implements IScreenDefinitionProvider {
  private readonly cache: RevisionedTenantCache<CacheEntry>;

  constructor(
    private readonly db: Firestore,
    ttlMs = SCHEMA_CACHE_TTL_MS,
    checkMs = SCHEMA_REVISION_CHECK_MS,
  ) {
    this.cache = new RevisionedTenantCache(db, (tenantId, stamp) => this.read(tenantId, stamp), ttlMs, checkMs);
  }

  async getScreens(tenantId: string): Promise<SchemaScreen[]> {
    return (await this.load(tenantId)).screens;
  }

  async getLookups(tenantId: string): Promise<SchemaLookup[]> {
    return (await this.load(tenantId)).lookups;
  }

  /** As telas e as listas do tenant no mesmo contexto — a forma que a camada de schema consome. */
  async getSchemaContext(tenantId: string): Promise<SchemaContext> {
    const entry = await this.load(tenantId);
    return createSchemaContext(entry.screens, entry.lookups, [], entry.fieldRulePresets);
  }

  private load(tenantId: string): Promise<CacheEntry> {
    return this.cache.get(tenantId);
  }

  private async read(tenantId: string, stamp: SchemaStamp): Promise<CacheEntry> {
    const index = usableSchemaIndex(stamp, Date.now());
    const [screens, derived] = await Promise.all([
      this.readScreens(tenantId),
      index !== null && !stamp.fresh ? index : this.readDerived(tenantId),
    ]);
    if (index === null) await saveSchemaIndex(this.db, tenantId, stamp.revision, derived);
    return { screens, ...derived };
  }

  private async readScreens(tenantId: string): Promise<SchemaScreen[]> {
    const snapshot = await this.db.collection(`tenants/${tenantId}/screenDefinitions`).get();

    // O documento inteiro vale aqui: front e back resolvem os campos com a MESMA função
    // (`resolveEntity`), então um ajuste feito no Form Design vale igualmente para a gravação por
    // automação. Descartar qualquer parte faria a tela e o workflow divergirem.
    return snapshot.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        // A tela pode descrever uma coleção que não leva o nome dela; é por essa coleção que a
        // declaração vale, aqui como no front.
        collection: typeof data.dataCollection === 'string' ? data.dataCollection : undefined,
        titleSingular: typeof data.titleSingular === 'string' ? data.titleSingular : doc.id,
        titlePlural: typeof data.titlePlural === 'string' ? data.titlePlural : undefined,
        titleFieldKey: typeof data.titleFieldKey === 'string' ? data.titleFieldKey : '',
        fields: Array.isArray(data.fields) ? (data.fields as FieldDefinition[]) : [],
        tagCollection: typeof data.tagCollection === 'string' ? data.tagCollection : undefined,
        eventPrefix: typeof data.eventPrefix === 'string' ? data.eventPrefix : undefined,
        hasDocuments: data.hasDocuments === true,
        hasNotes: data.hasNotes === true,
        tracksPortalViews: asPortalDeclaration(data.portal)?.trackViews === true,
        allowImport: data.allowImport === true,
        origin: typeof data.origin === 'string' ? (data.origin as FieldOrigin) : null,
        sourceId: typeof data.sourceId === 'string' ? data.sourceId : null,
        // Sem `keys`, a automação, o agente, o portal e a adoção viam só o açúcar `unique` de campo: a
        // chave declarada na TELA — a forma das chaves compostas — valia no formulário e em mais nada.
        keys: recordKeysOf(data.keys),
        // A sequência por pai conta dentro do registro que este campo aponta — a automação precisa
        // do mesmo campo que o formulário usa, senão os dois contariam em contadores diferentes.
        parentFieldKey: typeof data.parentFieldKey === 'string' && data.parentFieldKey ? data.parentFieldKey : null,
        editWindow: readEditWindow(data.editWindow),
        // Cru: `readRecordLock` o interpreta na gravação, e a declaração malformada TRAVA, como na regra.
        lock: data.lock === undefined || data.lock === null ? null : (data.lock as RecordLockSpec),
        recordLockParent: recordLockParentOf(data.parentEntity, data.parentFieldKey),
        // Sem ela, o relatório, o agente e o documento entregariam a uma pessoa o registro que a regra
        // esconde dela.
        memberVisibility: readMemberVisibility(data.memberVisibility),
        memberWritableFields: Array.isArray(data.memberWritableFields)
          ? (data.memberWritableFields as unknown[]).filter((field): field is string => typeof field === 'string')
          : null,
        listOrder: readListOrder(data.listOrder, Array.isArray(data.fields) ? (data.fields as FieldDefinition[]) : []),
        rollups: readScreenRollups({
          rollups: data.rollups,
          fields: Array.isArray(data.fields) ? (data.fields as FieldDefinition[]) : [],
          memberVisibility: data.memberVisibility,
        }),
      };
    });
  }

  /**
   * As listas e as máscaras a partir das coleções: cada lista por inteiro para saber o nome dela, e cada
   * pacote instalado por inteiro para achar as máscaras. É o que o índice gravado poupa (#150).
   */
  private async readDerived(tenantId: string): Promise<SchemaIndex> {
    const [lookupSnapshot, extensionSnapshot] = await Promise.all([
      this.db.collection(`tenants/${tenantId}/lookupDefinitions`).get(),
      this.db.collection(`tenants/${tenantId}/installed_extensions`).get(),
    ]);

    const lookups: SchemaLookup[] = lookupSnapshot.docs.map((doc) => ({
      collection: doc.id,
      label: typeof doc.data().label === 'string' ? (doc.data().label as string) : doc.id,
    }));

    // A mesma declaração que o formulário usa para mascarar e validar precisa valer aqui, senão a
    // gravação por automação divergiria da gravação pela tela. Só extensão LIGADA contribui.
    const fieldRulePresets: FieldRulePreset[] = extensionSnapshot.docs.flatMap((doc) => {
      const data = doc.data();
      if (data.active === false) return [];
      const contributes = data.package?.manifest?.contributes;
      if (!Array.isArray(contributes)) return [];
      return (contributes as Contribution[])
        .filter((contribution) => contribution?.point === DATA_FIELD_RULE_PRESET_POINT)
        .map(fieldRulePresetOf)
        .filter((preset): preset is FieldRulePreset => preset !== undefined);
    });

    return { lookups, fieldRulePresets };
  }

  async getScreen(tenantId: string, screenKey: string): Promise<SchemaScreen | undefined> {
    const screens = await this.getScreens(tenantId);
    return screens.find((screen) => screen.id === screenKey);
  }

  invalidate(tenantId: string): void {
    this.cache.invalidate(tenantId);
  }
}

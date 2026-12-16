// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/data/mappers/screenDefinitionMapper.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { AuditAction } from '../../domain/entities/AuditLog';
import { timestampToDate } from './firestoreDate';
import type { FieldDefinition, FieldOrigin, ScreenDefinition } from '../../domain/entities';
import { CUSTOM_FIELD_ENABLED_ENTITIES } from '../../domain/entities/entitySchemas';
import { asPortalDeclaration, type PortalDeclaration } from '../../domain/schema/portal';
import { readMobileScreen } from '../../domain/schema/ui/mobileScreen';

const toDate = timestampToDate;

const FIELD_ORIGINS: readonly FieldOrigin[] = ['builtin', 'plugin', 'design'];

const isFieldOrigin = (value: unknown): value is FieldOrigin =>
  typeof value === 'string' && FIELD_ORIGINS.includes(value as FieldOrigin);

/**
 * Uma tela cujo id é o de uma entidade fixa É a tela fixa — o `origin` gravado nem precisa ser
 * consultado. Nas demais, quem trouxe a tela grava o `origin`; a extensão é reconhecida pelo
 * `ownerPluginId` quando o campo faltar.
 */
const screenOrigin = (id: string, d: Record<string, unknown>): FieldOrigin => {
  if (CUSTOM_FIELD_ENABLED_ENTITIES.has(id)) return 'builtin';
  if (isFieldOrigin(d.origin)) return d.origin;
  return d.ownerPluginId ? 'plugin' : 'design';
};

const mapFields = (raw: unknown, screenOriginValue: FieldOrigin): FieldDefinition[] =>
  ((raw as FieldDefinition[] | undefined) ?? []).map((field) => ({
    ...field,
    origin: isFieldOrigin(field.origin)
      ? field.origin
      : field.ownerPluginId
        ? 'plugin'
        : screenOriginValue === 'builtin'
          ? 'design'
          : screenOriginValue,
  }));

/**
 * Converte o documento cru do Firestore em `ScreenDefinition`.
 *
 * ATENÇÃO: o mapeamento é campo a campo, então **toda propriedade nova de `ScreenDefinition`
 * precisa ser acrescentada aqui**. Esquecer significa gravar no Firestore e descartar na leitura —
 * o dado existe no banco mas nunca volta, e a tela parece "não ter salvo". `screenDefinitionMapper
 * .test.ts` guarda contra isso.
 */
export const mapScreenDefinition = (
  id: string,
  d: Record<string, unknown>,
  tenantId: string,
): ScreenDefinition => ({
  id,
  tenantId,
  origin: screenOrigin(id, d),
  titleSingular: (d.titleSingular as string | undefined) ?? '',
  titlePlural: (d.titlePlural as string | undefined) ?? '',
  titleNew: typeof d.titleNew === 'string' && d.titleNew.trim() !== '' ? d.titleNew : null,
  icon: (d.icon as string | undefined) ?? 'apps',
  fields: mapFields(d.fields, screenOrigin(id, d)),
  keys: (d.keys as ScreenDefinition['keys']) ?? null,
  titleFieldKey: (d.titleFieldKey as string | undefined) ?? '',
  subtitleFieldKey: (d.subtitleFieldKey as string | null | undefined) ?? null,
  imageFieldKey: (d.imageFieldKey as string | null | undefined) ?? null,
  hasNotes: (d.hasNotes as boolean | undefined) ?? false,
  hasDocuments: (d.hasDocuments as boolean | undefined) ?? false,
  hasTags: (d.hasTags as boolean | undefined) ?? false,
  tagCollection: (d.tagCollection as string | null | undefined) ?? null,
  dataCollection: (d.dataCollection as string | null | undefined) ?? null,
  eventPrefix: (d.eventPrefix as string | null | undefined) ?? null,
  auditActions: (d.auditActions as AuditAction[] | null | undefined) ?? null,
  recordTabPrefix: (d.recordTabPrefix as string | null | undefined) ?? null,
  memberWritableFields: (d.memberWritableFields as string[] | null | undefined) ?? null,
  authorCanDelete: (d.authorCanDelete as boolean | null | undefined) ?? null,
  // Como está gravado, pela mesma razão do `portal` logo abaixo; `readEditWindow` interpreta.
  editWindow: typeof d.editWindow === 'object' && d.editWindow !== null
    ? (d.editWindow as ScreenDefinition['editWindow'])
    : null,
  // Como está gravado, pela mesma razão: `readRecordLock` interpreta, e a regra lê a chave crua.
  lock: typeof d.lock === 'object' && d.lock !== null
    ? (d.lock as ScreenDefinition['lock'])
    : null,
  // Como está gravado, pela mesma razão: `readMemberVisibility` interpreta, e a regra compara o valor.
  memberVisibility: d.memberVisibility === undefined || d.memberVisibility === null
    ? null
    : (d.memberVisibility as ScreenDefinition['memberVisibility']),
  // Validado, mas devolvido COMO ESTÁ gravado: a regra cobra `portal.manage` de quem altera a chave, e
  // uma forma normalizada voltaria ao salvar como "alterada" — barrando quem só mexeu no título.
  portal: asPortalDeclaration(d.portal) ? (d.portal as PortalDeclaration) : undefined,
  listActions: (d.listActions as ScreenDefinition['listActions'] | undefined) ?? [],
  viewActionIds: (d.viewActionIds as string[] | undefined) ?? [],
  cardActionIds: (d.cardActionIds as string[] | undefined) ?? [],
  allowImport: (d.allowImport as boolean | null | undefined) ?? null,
  cardTemplate: (d.cardTemplate as ScreenDefinition['cardTemplate']) ?? null,
  // Como está gravado: quem ordena passa por `readListOrder`, que descarta a chave que a tela não responde mais.
  listOrder: Array.isArray(d.listOrder) ? (d.listOrder as ScreenDefinition['listOrder']) : null,
  // Como está gravado, pela mesma razão: quem mantém passa por `readRollups`. Descartar aqui faria o
  // Form Design apagar os rollups da tela na primeira gravação.
  rollups: Array.isArray(d.rollups) ? (d.rollups as ScreenDefinition['rollups']) : null,
  mobile: readMobileScreen(d.mobile),
  parentEntity: (d.parentEntity as string | null | undefined) ?? null,
  parentFieldKey: (d.parentFieldKey as string | null | undefined) ?? null,
  parentRelation: (d.parentRelation as ScreenDefinition['parentRelation']) ?? null,
  ownerPluginId: (d.ownerPluginId as string | null | undefined) ?? null,
  ownerPluginIds: (d.ownerPluginIds as string[] | null | undefined) ?? null,
  sourceId: (d.sourceId as string | null | undefined) ?? null,
  sourceRev: (d.sourceRev as number | null | undefined) ?? null,
  managed: (d.managed as boolean | null | undefined) ?? null,
  hideFromSidebar: (d.hideFromSidebar as boolean | null | undefined) ?? null,
  hideFromParentTabs: (d.hideFromParentTabs as boolean | null | undefined) ?? null,
  hideRecordsFromCommandPalette: (d.hideRecordsFromCommandPalette as boolean | null | undefined) ?? null,
  sidebarOrder: (d.sidebarOrder as number | undefined) ?? 0,
  enabled: (d.enabled as boolean | undefined) ?? true,
  createdAt: toDate(d.createdAt),
  createdBy: (d.createdBy as string | undefined) ?? '',
  updatedAt: toDate(d.updatedAt),
  updatedBy: d.updatedBy as string | undefined,
  updatedByName: d.updatedByName as string | undefined,
  updatedByPhotoURL: d.updatedByPhotoURL as string | undefined,
});

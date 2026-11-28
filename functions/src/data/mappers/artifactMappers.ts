// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/data/mappers/artifactMappers.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import { artifactAccessOf } from '../../domain/schema/access/artifactAccess';
import { reportVouchOf } from '../../domain/schema/report/reportDoor';
import type { ReportSpec } from '../../domain/schema/report/reportSpec';
import type { WorkflowDateReached, WorkflowSchedule } from '../../domain/schema/workflowClock';
import type { WorkflowChangeType } from '../../domain/schema/workflowChangeFilter';
import type { MailFilter } from '../../domain/schema/mailbox';
import type { ActionDefinition, LookupDefinition, LookupOption, TagDefinition } from '../../domain/entities';
import type { WorkflowDefinition, WorkflowParameter, WorkflowStep } from '../../domain/entities/Workflow';
import type { Script, ScriptOutputParam } from '../../domain/entities/Script';
import type { ReportDefinition } from '../../domain/entities/Report';
import { timestampToDate, timestampToDateOrNow } from './firestoreDate';

/**
 * Os artefatos de um escritório, do documento à entidade — um mapeador só para o front e para a
 * instalação no servidor (#59). A convergência de uma extensão decide o que reusar, reescrever ou
 * remover pelo que LÊ; duas leituras do mesmo documento discordando em um valor padrão (`enabled`,
 * `icon`) fariam a tela e o servidor instalarem coisas diferentes do mesmo pacote.
 */

export const mapActionDoc = (id: string, d: Record<string, unknown>, tenantId: string): ActionDefinition => ({
  id,
  tenantId,
  key: (d.key as string | undefined) ?? '',
  title: (d.title as string | undefined) ?? '',
  icon: (d.icon as string | undefined) ?? 'apps',
  workflowId: (d.workflowId as string | undefined) ?? '',
  command: (d.command as string | null | undefined) ?? null,
  hiddenWhen: (d.hiddenWhen as string | null | undefined) ?? null,
  activeWhen: (d.activeWhen as string | null | undefined) ?? null,
  disabledWhen: (d.disabledWhen as string | null | undefined) ?? null,
  confirmMessage: (d.confirmMessage as string | null | undefined) ?? null,
  promptParameters: (d.promptParameters as boolean | null | undefined) ?? null,
  parameterDefaults: (d.parameterDefaults as Record<string, string> | null | undefined) ?? null,
  danger: (d.danger as boolean | undefined) ?? false,
  enabled: (d.enabled as boolean | undefined) ?? true,
  order: (d.order as number | undefined) ?? 0,
  ownerPluginId: (d.ownerPluginId as string | null | undefined) ?? null,
  ownerPluginIds: (d.ownerPluginIds as string[] | null | undefined) ?? null,
  sourceId: (d.sourceId as string | null | undefined) ?? null,
  sourceRev: (d.sourceRev as number | null | undefined) ?? null,
  contentPluginId: (d.contentPluginId as string | null | undefined) ?? null,
  createdAt: timestampToDate(d.createdAt),
  createdBy: (d.createdBy as string | undefined) ?? '',
  updatedAt: timestampToDate(d.updatedAt),
  updatedBy: d.updatedBy as string | undefined,
  updatedByName: d.updatedByName as string | undefined,
  updatedByPhotoURL: d.updatedByPhotoURL as string | undefined,
});


export const mapWorkflowDefinitionDoc = (id: string, d: Record<string, unknown>, tenantId: string): WorkflowDefinition => ({
  id,
  tenantId,
  name: d.name as string,
  description: (d.description as string | undefined) ?? undefined,
  eventName: d.eventName as string,
  lookupCollection: (d.lookupCollection as string | undefined) ?? undefined,
  parameters: (d.parameters as WorkflowParameter[] | undefined) ?? undefined,
  schedule: (d.schedule as WorkflowSchedule | undefined) ?? undefined,
  dateReached: (d.dateReached as WorkflowDateReached | undefined) ?? undefined,
  changeType: (d.changeType as WorkflowChangeType | null | undefined) ?? null,
  changedFields: Array.isArray(d.changedFields) ? (d.changedFields as string[]) : null,
  mailFilter: (d.mailFilter as MailFilter | null | undefined) ?? null,
  subscribable: d.subscribable === true,
  access: artifactAccessOf(d.access),
  ownerPluginId: (d.ownerPluginId as string | undefined) ?? undefined,
  ownerPluginIds: (d.ownerPluginIds as string[] | undefined) ?? undefined,
  sourceId: (d.sourceId as string | undefined) ?? undefined,
  sourceRev: (d.sourceRev as number | null | undefined) ?? null,
  contentPluginId: (d.contentPluginId as string | null | undefined) ?? null,
  enabled: (d.enabled as boolean) ?? false,
  version: (d.version as number) ?? 1,
  condition: (d.condition as WorkflowDefinition['condition']) ?? { kind: 'AlwaysTrue' },
  steps: (d.steps as WorkflowStep[]) ?? [],
  createdAt: timestampToDate(d.createdAt),
  updatedAt: timestampToDate(d.updatedAt),
});


export const mapScriptDoc = (id: string, d: Record<string, unknown>, tenantId: string): Script => ({
  id,
  tenantId,
  name: d.name as string,
  description: (d.description as string | undefined) ?? undefined,
  sourceTs: (d.sourceTs as string | undefined) ?? '',
  compiledJs: (d.compiledJs as string | undefined) ?? '',
  inputParams: (d.inputParams as WorkflowParameter[] | undefined) ?? [],
  outputParams: (d.outputParams as ScriptOutputParam[] | undefined) ?? [],
  ownerPluginId: (d.ownerPluginId as string | null | undefined) ?? null,
  ownerPluginIds: (d.ownerPluginIds as string[] | null | undefined) ?? null,
  sourceId: (d.sourceId as string | null | undefined) ?? null,
  sourceRev: (d.sourceRev as number | null | undefined) ?? null,
  contentPluginId: (d.contentPluginId as string | null | undefined) ?? null,
  createdAt: timestampToDate(d.createdAt),
  updatedAt: timestampToDate(d.updatedAt),
});


export const mapLookupDefinitionDoc = (id: string, d: Record<string, unknown>): LookupDefinition => ({
  collection: id,
  label: (d.label as string | undefined) ?? id,
  ownerPluginId: (d.ownerPluginId as string | null | undefined) ?? null,
  ownerPluginIds: (d.ownerPluginIds as string[] | undefined) ?? [],
  createdAt: timestampToDateOrNow(d.createdAt),
  createdBy: (d.createdBy as string | undefined) ?? '',
});


export const mapLookupOptionDoc = (d: Record<string, unknown>): LookupOption => ({
  key: d.key as string,
  label: d.label as string,
  color: d.color as string | undefined,
  isStatic: false,
});


export const mapTagDefinitionDoc = (id: string, d: Record<string, unknown>): TagDefinition => ({
  collection: id,
  label: (d.label as string | undefined) ?? id,
  ownerPluginId: (d.ownerPluginId as string | null | undefined) ?? null,
  ownerPluginIds: (d.ownerPluginIds as string[] | undefined) ?? [],
  createdAt: timestampToDateOrNow(d.createdAt),
  createdBy: (d.createdBy as string | undefined) ?? '',
});


export const mapReportDoc = (id: string, d: Record<string, unknown>, tenantId: string): ReportDefinition => ({
  id,
  tenantId,
  key: (d.key as string | undefined) ?? id,
  title: (d.title as string | undefined) ?? '',
  description: (d.description as string | null | undefined) ?? null,
  icon: (d.icon as string | null | undefined) ?? null,
  spec: d.spec as ReportSpec,
  origin: (d.origin as ReportDefinition['origin'] | undefined) ?? 'design',
  ownerPluginId: (d.ownerPluginId as string | null | undefined) ?? null,
  ownerPluginIds: (d.ownerPluginIds as string[] | null | undefined) ?? null,
  sourceId: (d.sourceId as string | null | undefined) ?? null,
  sourceRev: (d.sourceRev as number | null | undefined) ?? null,
  contentPluginId: (d.contentPluginId as string | null | undefined) ?? null,
  managed: (d.managed as boolean | null | undefined) ?? null,
  enabled: (d.enabled as boolean | undefined) ?? true,
  hideFromSidebar: (d.hideFromSidebar as boolean | null | undefined) ?? null,
  sidebarOrder: (d.sidebarOrder as number | null | undefined) ?? null,
  createdBy: (d.createdBy as string | null | undefined) ?? null,
  ownerId: (d.ownerId as string | null | undefined) ?? null,
  vouch: reportVouchOf(d.vouch),
  createdAt: timestampToDate(d.createdAt),
  updatedAt: timestampToDate(d.updatedAt),
});


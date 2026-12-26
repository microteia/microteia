// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/access/index.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

export type {
  AccessPermission,
  AccessRequirement,
  CrudAction,
  ParsedAccessPermission,
} from './permission';
export {
  ANNOTATE_ACTION,
  ATTACH_ACTION,
  CONTAINED_ACTIONS,
  CRUD_ACTIONS,
  IMPORT_ACTION,
  TAG_ACTION,
  annotatePermissionId,
  attachPermissionId,
  collectionPermissionId,
  importPermissionId,
  isValidAccessPermissionId,
  parseAccessPermission,
  tagPermissionId,
  validateAccessPermission,
  validateAccessRequirement,
} from './permission';

export {
  ACCESS_API_VERSION,
  ACCESS_EXTENSION_POINTS,
  ACCESS_PERMISSION_POINT,
  ACCESS_REQUIREMENT_POINT,
  ACCESS_RESOURCE_POINT,
  accessPermissionContribution,
  accessPermissionOf,
  accessRequirementContribution,
  accessResourceContribution,
  declaredPermissionsOf,
  declaredRequirementsOf,
  declaredResourcesOf,
} from './extensionPoints';

export { KERNEL_CATALOG_FINGERPRINT } from './catalogFingerprint';

export {
  KERNEL_PERMISSIONS,
  KERNEL_PERMISSION_RESOURCES,
  PERMISSION_AGENT_MANAGE,
  PERMISSION_AGENT_SKILLS_MANAGE,
  PERMISSION_AGENT_SKILLS_PERSONAL,
  PERMISSION_AI_MANAGE,
  PERMISSION_INTEGRATIONS_MANAGE,
  PERMISSION_MAILBOXES_CONNECT,
  PERMISSION_MAILBOXES_MANAGE,
  PERMISSION_AUDIT_READ,
  PERMISSION_AUDIT_MANAGE,
  PERMISSION_MFA_MANAGE,
  PERMISSION_AUTOMATION_MANAGE,
  PERMISSION_AUTOMATION_RUN,
  PERMISSION_DATA_PROCESSOR_USE,
  PERMISSION_DOCUMENT_TYPES_MANAGE,
  PERMISSION_EXTENSIONS_MANAGE,
  PERMISSION_MEMBERS_MANAGE,
  PERMISSION_REPORTS_MANAGE,
  PERMISSION_REPORTS_PERSONAL,
  PERMISSION_DOCUMENT_TEMPLATES_MANAGE,
  PERMISSION_DOWNLOADS_MANAGE,
  PERMISSION_DOCUMENTS_GENERATE,
  PERMISSION_PORTAL_MANAGE,
  PERMISSION_PORTAL_ACTIVITY,
  PERMISSION_PORTAL_CONTENT,
  PERMISSION_RECORD_IMPORT_RUN,
  PERMISSION_ROLES_MANAGE,
  PERMISSION_SCREENS_MANAGE,
  PERMISSION_SETTINGS_MANAGE,
  PERMISSION_TENANT_UPDATE,
  PERMISSION_TENANT_PREFIX_MANAGE,
  PERMISSION_TRANSLATIONS_MANAGE,
} from './kernelPermissions';

export type {
  CatalogPermission,
  DeclaredPermission,
  DerivedResourceAction,
  DeclaredRequirement,
  PermissionCatalog,
  PermissionResource,
  ResolvedPermissions,
  ResourceLabel,
} from './resolvePermissions';
export { buildPermissionCatalog, dependenciesOf, resolveEffective } from './resolvePermissions';
export { requiredBySelection, withDependencies } from './permissionSelection';

export type { AssignedRole, MemberPermissions } from './memberPermissions';
export {
  UNRESTRICTED_PERMISSION,
  explicitPermissionsOf,
  grants,
  grantsAll,
  grantsAny,
  isUnrestricted,
  memberPermissions,
} from './memberPermissions';

export {
  PLAN_DENIAL_PREFIX,
  applyPlanCeiling,
  containedPermissionIds,
  deniedByPlan,
  grantedEntries,
  isPlanDenialEntry,
  planDenialEntry,
  planDeniedClosure,
} from './planCeiling';

export {
  ambientEntity,
  ambientPermissions,
  resetAmbientPermissions,
  setAmbientEntity,
  setAmbientPermissions,
} from './permissionGate';

export { ENTITY_PLACEHOLDER, matchesPermission } from './permissionPattern';

export type { AccessUpgradeId } from './accessUpgrades';
export {
  ACCESS_UPGRADES,
  ACCESS_UPGRADE_AUTHOR,
  pendingAccessUpgrades,
  upgradeRolePermissions,
} from './accessUpgrades';

export type {
  AccessArtifact,
  ArtifactAccess,
  RestrictedReportSource,
  RestrictedWorkflowSource,
  WorkflowDoor,
} from './artifactAccess';
export {
  ARTIFACT_ACCESS_SINCE_KERNEL,
  REPORT_RESOURCE_PREFIX,
  REPORT_VIEW_ACTION,
  WORKFLOW_RESOURCE_PREFIX,
  WORKFLOW_RUN_ACTION,
  artifactAccessOf,
  artifactPermissionResources,
  chosenPermission,
  isRestricted,
  reportViewPermissionId,
  reportViewResourceId,
  workflowRunPermissionId,
  workflowRunPermissions,
  workflowRunResourceId,
} from './artifactAccess';

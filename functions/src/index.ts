import { initFirebase } from './infrastructure/firebase/initFirebase';

initFirebase();

export { agentMcp } from './infrastructure/handlers/agentMcp';
export { versionAgentSkill, versionPersonalAgentSkill } from './infrastructure/handlers/agentSkillVersions';
export { createAgentGrant } from './infrastructure/handlers/createAgentGrant';
export { revokeAgentGrant } from './infrastructure/handlers/revokeAgentGrant';
export { agentOAuth } from './infrastructure/handlers/agentOAuth';
export { getAgentAuthRequest, consentAgentAuthRequest } from './infrastructure/handlers/agentOAuthConsent';
export { assistantChat } from './infrastructure/handlers/assistantChat';
export { assistantConversation } from './infrastructure/handlers/assistantConversation';
export { conversationWebhook, onConversationEvent, manageConversations, sweepConversations } from './infrastructure/handlers/conversations';
export { callAIProxy } from './infrastructure/handlers/callAIProxy';
export { detectWorkflows } from './infrastructure/handlers/detectWorkflows';
export { runWorkflow } from './infrastructure/handlers/runWorkflow';
export { rerunWorkflowExecution } from './infrastructure/handlers/rerunWorkflowExecution';
export { completeWorkflowTask } from './infrastructure/handlers/completeWorkflowTask';
export { decidePortalTask } from './infrastructure/handlers/decidePortalTask';
export { delegateWorkflowTask } from './infrastructure/handlers/delegateWorkflowTask';
export { workflowWebhook, manageWorkflowWebhook } from './infrastructure/handlers/workflowWebhook';
export { runScript } from './infrastructure/handlers/runScript';
export { runAction } from './infrastructure/handlers/runAction';
export { runReport } from './infrastructure/handlers/runReport';
export { draftReport } from './infrastructure/handlers/draftReport';
export { vouchReport } from './infrastructure/handlers/vouchReport';
export { importRecords } from './infrastructure/handlers/importRecords';
export { renderDocument } from './infrastructure/handlers/renderDocument';
export { onDownloadDeleted } from './infrastructure/handlers/onDownloadDeleted';
export { attachDownloadToRecord } from './infrastructure/handlers/attachDownloadToRecord';
export { previewDocument } from './infrastructure/handlers/previewDocument';
export { getUserInfo } from './infrastructure/handlers/getUserInfo';
export { checkNicknameAvailability } from './infrastructure/handlers/checkNicknameAvailability';
export { claimNickname } from './infrastructure/handlers/claimNickname';
export { addTenantMember } from './infrastructure/handlers/addTenantMember';
export { removeTenantMember } from './infrastructure/handlers/removeTenantMember';
export { transferOrganizationOwnership } from './infrastructure/handlers/transferOrganizationOwnership';
export { setOrganizationSuspended } from './infrastructure/handlers/setOrganizationSuspended';
export { setUserDisabled } from './infrastructure/handlers/setUserDisabled';
export { deleteUserAccount } from './infrastructure/handlers/deleteUserAccount';
export { deleteOrganization, sweepDeletedOrganizations } from './infrastructure/handlers/deleteOrganization';
export { onUserCreated } from './infrastructure/handlers/onUserCreated';
export {
  invitePortalUser,
  revokePortalUser,
  getPortalContext,
  getPortalDocumentUrl,
  recordPortalView,
  portalRecordActions,
  submitPortalRecord,
  attachPortalDocument,
} from './infrastructure/handlers/portalAccess';
export {
  getPortalSignInOptions,
  startPortalSignIn,
  completePortalSignIn,
  managePortalSignIn,
} from './infrastructure/handlers/portalSignIn';
export {
  projectPortalRecord,
  projectPortalDocument,
  refreshPortalAudience,
  reprojectPortalOnScreenChange,
  runPortalReprojection,
} from './infrastructure/handlers/portalProjection';
export {
  materializePermissionsOnExtensionChange,
  materializePermissionsOnMemberChange,
  materializePermissionsOnOnboardingChange,
  materializePermissionsOnPlanChange,
  materializePermissionsOnRoleChange,
  materializePermissionsOnScreenChange,
  materializePermissionsOnTenantPlanChange,
  materializePermissionsOnWorkflowAccessChange,
  materializePermissionsOnReportAccessChange,
} from './infrastructure/handlers/materializeMemberPermissions';
export { syncTenantPermissions } from './infrastructure/handlers/syncTenantPermissions';
export { startDefaultExtensionsOnboarding } from './infrastructure/handlers/startDefaultExtensionsOnboarding';
export { auditFlatEntityChange } from './infrastructure/handlers/auditFlatEntityChange';
export { auditNestedEntityChange } from './infrastructure/handlers/auditNestedEntityChange';
export { auditTenantDeleted } from './infrastructure/handlers/auditTenantDeleted';
export { backupDeletedAuditLog } from './infrastructure/handlers/backupDeletedAuditLog';
export { exportAuditArchive, manageAuditArchive } from './infrastructure/handlers/auditArchive';
export { secondFactor, manageMemberMfa } from './infrastructure/handlers/memberMfa';
export { createOrganization } from './infrastructure/handlers/createOrganization';
export { logClientError } from './infrastructure/handlers/logClientError';
export {
  manageNotificationEmail,
  manageNotificationSms,
  notificationOptOut,
  getWebPushPublicKey,
} from './infrastructure/handlers/notifications';
export { onWorkflowEventCreated } from './infrastructure/handlers/onWorkflowEventCreated';
export { syncWorkflowClock, runWorkflowClock, versionWorkflowDefinition, versionScript } from './infrastructure/handlers/workflowClock';
export { onHttpDispatchWritten } from './infrastructure/handlers/httpDispatch';
export { pollMailboxes, manageMailbox, mailInbound, onMailMessageDeleted } from './infrastructure/handlers/mailboxes';
export { testHttpRequest } from './infrastructure/handlers/testHttpRequest';
export { getWorkflowStepCatalog } from './infrastructure/handlers/getWorkflowStepCatalog';
export { publishWorkflowEventOnEntityChange } from './infrastructure/handlers/publishWorkflowEventOnEntityChange';
export { publishWorkflowEventOnAuditLog } from './infrastructure/handlers/publishWorkflowEventOnAuditLog';
export { recomputeAggregatesOnEntityChange } from './infrastructure/handlers/recomputeAggregatesOnEntityChange';
export {
  reconcileAggregatesOnScreenChange,
  runAggregateBackfill,
  reconcileAggregates,
} from './infrastructure/handlers/aggregateBackfill';
export {
  updateRollupsOnRecordChange,
  reconcileRollupsOnScreenChange,
  runRollupBackfill,
} from './infrastructure/handlers/rollups';
export { seedExtensionRecords } from './infrastructure/handlers/screenSeeds';
export {
  stampSchemaRevisionOnScreenChange,
  stampSchemaRevisionOnExtensionChange,
  stampSchemaRevisionOnLookupChange,
} from './infrastructure/handlers/schemaRevision';
export {
  deriveRecordSearchOnEntityChange,
  runRecordSearchJob,
  reconcileRecordSearchOnScreenChange,
  reconcileRecordSearch,
  searchRecords,
} from './infrastructure/handlers/recordSearch';
export { reconcileVisibilityRootsOnScreenChange, runVisibilityRootJob } from './infrastructure/handlers/visibilityRoots';
export {
  reconcileRecordKeysOnScreenChange,
  runRecordKeyAdoption,
  recheckRecordKeysOnEntityChange,
  reconcileRecordKeys,
} from './infrastructure/handlers/recordKeyAdoption';
export { onNoteChange } from './infrastructure/handlers/workflow/onNoteChange';
export { onDocumentChange } from './infrastructure/handlers/workflow/onDocumentChange';
export { getExpressionFunctions } from './infrastructure/handlers/getExpressionFunctions';
export { countExtensionInstalls, aggregateExtensionRatings } from './infrastructure/handlers/extensionStats';
export { publishExtension } from './infrastructure/handlers/publishExtension';
export { installExtension } from './infrastructure/handlers/installExtension';
export { installDefaultExtensions } from './infrastructure/handlers/installDefaultExtensions';

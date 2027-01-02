import { FirestoreConversationChannelRepository } from '../../data/repositories/FirestoreConversationChannelRepository';
import { FirestoreConversationRepository } from '../../data/repositories/FirestoreConversationRepository';
import { StorageConversationMediaStore } from '../../data/services/conversations/StorageConversationMediaStore';
import { WhatsAppCloudTransport } from '../../data/services/conversations/WhatsAppCloudTransport';
import type { IConversationChannelRepository, IConversationMediaStore, IConversationRepository } from '../../domain/repositories/IConversationRepository';
import type { IConversationTransport } from '../../domain/repositories/IConversationTransport';
import { PERMISSION_CONVERSATIONS_REPLY, conversationPolicyOf } from '../../domain/schema/conversation/conversation';
import type { ConversationAgent } from '../../domain/schema/conversation/conversation';
import { CONVERSATION_PROCESS_FUNCTION, CONVERSATION_WEBHOOK_FUNCTION } from '../../domain/schema/conversation/conversationBackend';
import { makeConversationDeskUseCase } from '../../domain/usecases/ConversationDeskUseCase';
import type { ConversationDeskUseCase } from '../../domain/usecases/ConversationDeskUseCase';
import { makeManageConversationChannelsUseCase } from '../../domain/usecases/ManageConversationChannelsUseCase';
import type { ManageConversationChannelsUseCase } from '../../domain/usecases/ManageConversationChannelsUseCase';
import { makeProcessConversationEventUseCase } from '../../domain/usecases/ProcessConversationEventUseCase';
import type { ProcessConversationEventUseCase } from '../../domain/usecases/ProcessConversationEventUseCase';
import { makeReceiveConversationEventsUseCase } from '../../domain/usecases/ReceiveConversationEventsUseCase';
import type { ReceiveConversationEventsUseCase } from '../../domain/usecases/ReceiveConversationEventsUseCase';
import { makeSweepConversationsUseCase } from '../../domain/usecases/SweepConversationsUseCase';
import type { SweepConversationsUseCase } from '../../domain/usecases/SweepConversationsUseCase';
import { makeConversationIdentityUseCase } from '../../domain/usecases/ConversationIdentityUseCase';
import type { ConversationIdentityUseCase } from '../../domain/usecases/ConversationIdentityUseCase';
import { makeRecognizeConversationGuestUseCase } from '../../domain/usecases/RecognizeConversationGuestUseCase';
import { portalSubjectKey } from '../../domain/schema/portal';
import { makeFindConversationRecordsUseCase } from '../../domain/usecases/FindConversationRecordsUseCase';
import { conversationCodeMailer } from '../conversations/conversationCodeMailer';
import { conversationTexts } from '../conversations/conversationTexts';
import { conversationTeamNotifier } from '../conversations/conversationTeamNotifier';
import { isOrganizationGone, isOrganizationSuspended } from '../organization/organizationSuspension';
import { getBucket, getDb } from '../firebase/initFirebase';
import { getAuth } from 'firebase-admin/auth';
import { FirebasePortalAccountService, FirebasePortalInviteQuota, FirebasePortalRepository } from '../../data/repositories/FirebasePortalRepository';
import { makePortalAccessAudit, makePortalSignInAudit } from '../portal/portalAccessAudit';
import {
  FirebasePortalIdentityAccountService,
  FirebasePortalIdentityConfigRepository,
  FirebasePortalIdentityRepository,
  FirebasePortalSignInRequestRepository,
} from '../../data/repositories/FirebasePortalIdentity';
import { FetchOidcClient } from '../portal/oidc/FetchOidcClient';
import type { IOidcClient, IPortalIdentityConfigRepository, IPortalIdentityRepository } from '../../domain/repositories/IPortalIdentity';
import {
  makeCompletePortalSignInUseCase,
  makeGetPortalSignInOptionsUseCase,
  makeManagePortalSignInUseCase,
  makeStartPortalSignInUseCase,
  type CompletePortalSignInUseCase,
  type GetPortalSignInOptionsUseCase,
  type ManagePortalSignInUseCase,
  type StartPortalSignInUseCase,
} from '../../domain/usecases/PortalIdentityUseCases';
import type { IPortalRepository } from '../../domain/repositories/IPortalRepository';
import {
  makeProjectPortalDocumentUseCase,
  makeProjectPortalRecordUseCase,
  makeRefreshPortalAudienceUseCase,
  makeRefreshPortalReferenceLabelsUseCase,
} from '../../domain/usecases/PortalProjectionUseCases';
import {
  makeEnsurePortalProjectionRevisionUseCase,
  makeNudgePortalReprojectionsUseCase,
  makeRunPortalReprojectionRoundUseCase,
  makeStartPortalReprojectionUseCase,
} from '../../domain/usecases/PortalReprojectionUseCases';
import type {
  EnsurePortalProjectionRevisionUseCase,
  NudgePortalReprojectionsUseCase,
  RunPortalReprojectionRoundUseCase,
  StartPortalReprojectionUseCase,
} from '../../domain/usecases/PortalReprojectionUseCases';
import type {
  ProjectPortalDocumentUseCase,
  ProjectPortalRecordUseCase,
  RefreshPortalAudienceUseCase,
  RefreshPortalReferenceLabelsUseCase,
} from '../../domain/usecases/PortalProjectionUseCases';
import {
  makeGetPortalContextUseCase,
  makeGetPortalDocumentUrlUseCase,
  makeRecordPortalViewUseCase,
  makeInvitePortalUserUseCase,
  makeRevokePortalUserUseCase,
  makeSubmitPortalRecordUseCase,
  makeListPortalCreateTargetsUseCase,
  makeUpdatePortalRecordUseCase,
  makeAttachPortalDocumentUseCase,
} from '../../domain/usecases/PortalAccessUseCases';
import { portalRecordWriter } from '../portal/portalRecordWriter';
import { portalActivityNotifier } from '../portal/portalActivityNotifier';
import { portalViewRecorder } from '../portal/portalViewRecorder';
import { portalActionRunner } from '../portal/portalActionRunner';
import {
  makeListPortalRecordActionsUseCase,
  makeRunPortalRecordActionUseCase,
  type ListPortalRecordActionsUseCase,
  type RunPortalRecordActionUseCase,
} from '../../domain/usecases/PortalActionUseCases';
import { makeTrackPortalView, type TrackPortalView } from '../../domain/usecases/PortalViewUseCases';
import type { IPortalViewMarks } from '../../domain/repositories/IPortalViewMarks';
import { FirebasePortalViewMarks } from '../../data/repositories/FirebasePortalViewMarks';
import type {
  GetPortalContextUseCase,
  GetPortalDocumentUrlUseCase,
  RecordPortalViewUseCase,
  InvitePortalUserUseCase,
  RevokePortalUserUseCase,
  SubmitPortalRecordUseCase,
  ListPortalCreateTargetsUseCase,
  UpdatePortalRecordUseCase,
  AttachPortalDocumentUseCase,
  AttachPortalDocumentDeps,
  PortalAccessDeps,
} from '../../domain/usecases/PortalAccessUseCases';
import { FirebaseAuditLogRepository } from '../../data/repositories/FirebaseAuditLogRepository';
import { FirebaseExtensionStatsRepository } from '../../data/repositories/FirebaseExtensionStatsRepository';
import { FirebaseExtensionPublicationRepository } from '../../data/repositories/FirebaseExtensionPublicationRepository';
import { FirebaseOfficeDefaultsRepository } from '../../data/repositories/FirebaseOfficeDefaultsRepository';
import {
  makeStageOfficeDefaultsUseCase,
  type StageOfficeDefaultsUseCase,
} from '../../domain/usecases/StageOfficeDefaultsUseCase';
import {
  makePublishExtensionUseCase,
  type PublishExtensionUseCase,
} from '../../domain/usecases/PublishExtensionUseCase';
import {
  makeRecountExtensionInstallsUseCase,
  makeRecountExtensionRatingsUseCase,
} from '../../domain/usecases/RecountExtensionStatsUseCase';
import type {
  RecountExtensionInstallsUseCase,
  RecountExtensionRatingsUseCase,
} from '../../domain/usecases/RecountExtensionStatsUseCase';
import type { IExtensionStatsRepository } from '../../domain/repositories/IExtensionStatsRepository';
import { UserProfileLookupService } from '../../data/services/UserProfileLookupService';
import { FkNameEnricherService } from '../../data/services/FkNameEnricherService';
import { PermissionCatalogCache } from '../../data/services/PermissionCatalogCache';
import { InstalledExtensionCache } from '../../data/services/InstalledExtensionCache';
import { BusinessCalendarLoader } from '../../data/services/BusinessCalendarLoader';
import { makeMaterializeMemberPermissionsUseCase } from '../../domain/usecases/MaterializeMemberPermissionsUseCase';
import type { MaterializeMemberPermissionsUseCase } from '../../domain/usecases/MaterializeMemberPermissionsUseCase';
import { makeApplyAccessUpgradesUseCase } from '../../domain/usecases/ApplyAccessUpgradesUseCase';
import type { ApplyAccessUpgradesUseCase } from '../../domain/usecases/ApplyAccessUpgradesUseCase';
import { makeApplyPlanAccessUpgradesUseCase } from '../../domain/usecases/ApplyPlanAccessUpgradesUseCase';
import type { ApplyPlanAccessUpgradesUseCase } from '../../domain/usecases/ApplyPlanAccessUpgradesUseCase';
import { makeCreateAuditLogUseCase } from '../../domain/usecases/CreateAuditLogUseCase';
import { SYSTEM_ACTOR_NAME } from '../../domain/repositories/IUserProfileLookupService';
import type { CreateAuditLogUseCase } from '../../domain/usecases/CreateAuditLogUseCase';
import { makeLogClientErrorUseCase } from '../../domain/usecases/LogClientErrorUseCase';
import type { LogClientErrorUseCase } from '../../domain/usecases/LogClientErrorUseCase';
import type { IAuditLogRepository } from '../../domain/repositories/IAuditLogRepository';
import type { IUserProfileLookupService } from '../../domain/repositories/IUserProfileLookupService';
import type { IFkNameEnricherService } from '../../domain/repositories/IFkNameEnricherService';
import { FirebaseAIConnectionRepository } from '../../data/repositories/FirebaseAIConnectionRepository';
import { FirebaseTenantMemberRepository } from '../../data/repositories/FirebaseTenantMemberRepository';
import { FirebaseAgentSkillSource } from '../../data/repositories/FirebaseAgentSkillSource';
import { FirestoreAgentSkillVersionStore } from '../../data/repositories/FirestoreAgentSkillVersionStore';
import { FirebaseAgentGrantRepository } from '../../data/repositories/FirebaseAgentGrantRepository';
import { FirebaseAssistantConversationRepository } from '../../data/repositories/FirebaseAssistantConversationRepository';
import { FirebaseAgentAuthRequestRepository } from '../../data/repositories/FirebaseAgentAuthRequestRepository';
import { FirebaseUserRepository } from '../../data/repositories/FirebaseUserRepository';
import { FirebaseNicknameRepository } from '../../data/repositories/FirebaseNicknameRepository';
import { FirebaseTenantRepository } from '../../data/repositories/FirebaseTenantRepository';
import { FirebaseTenantSettingsRepository } from '../../data/repositories/FirebaseTenantSettingsRepository';
import { makeGetDefaultAICredentialsUseCase } from '../../domain/usecases/GetDefaultAICredentialsUseCase';
import { makeCallAIAnalysisUseCase } from '../../domain/usecases/CallAIAnalysisUseCase';
import { makeCallAIUseCase } from '../../domain/usecases/CallAIUseCase';
import { makeGetUserInfoUseCase } from '../../domain/usecases/GetUserInfoUseCase';
import { makeCheckNicknameAvailabilityUseCase } from '../../domain/usecases/CheckNicknameAvailabilityUseCase';
import { makeClaimNicknameUseCase } from '../../domain/usecases/ClaimNicknameUseCase';
import { makeAddTenantMemberUseCase } from '../../domain/usecases/AddTenantMemberUseCase';
import { makeRemoveTenantMemberUseCase } from '../../domain/usecases/RemoveTenantMemberUseCase';
import { makeBootstrapUserUseCase } from '../../domain/usecases/BootstrapUserUseCase';
import type { GetDefaultAICredentialsUseCase } from '../../domain/usecases/GetDefaultAICredentialsUseCase';
import type { CallAIAnalysisUseCase } from '../../domain/usecases/CallAIAnalysisUseCase';
import type { CallAIUseCase } from '../../domain/usecases/CallAIUseCase';
import type { GetUserInfoUseCase } from '../../domain/usecases/GetUserInfoUseCase';
import type { CheckNicknameAvailabilityUseCase } from '../../domain/usecases/CheckNicknameAvailabilityUseCase';
import type { ClaimNicknameUseCase } from '../../domain/usecases/ClaimNicknameUseCase';
import type { AddTenantMemberUseCase } from '../../domain/usecases/AddTenantMemberUseCase';
import type { RemoveTenantMemberUseCase } from '../../domain/usecases/RemoveTenantMemberUseCase';
import type { BootstrapUserUseCase } from '../../domain/usecases/BootstrapUserUseCase';
import type { IAIProviderService } from '../../domain/repositories/IAIProviderService';
import type { IAIChatProviderService } from '../../domain/repositories/IAIChatProviderService';
import type { IAIConnectionRepository } from '../../domain/repositories/IAIConnectionRepository';
import type { ITenantRepository } from '../../domain/repositories/ITenantRepository';
import type { ITenantSettingsRepository } from '../../domain/repositories/ITenantSettingsRepository';
import type { ITenantMemberRepository } from '../../domain/repositories/ITenantMemberRepository';
import type { IAgentSkillSource } from '../../domain/repositories/IAgentSkillSource';
import type { IAgentGrantRepository } from '../../domain/repositories/IAgentGrantRepository';
import type { IAssistantUploadStore } from '../../domain/repositories/IAssistantUploadStore';
import { FirebaseAssistantUploadStore } from '../../data/services/FirebaseAssistantUploadStore';
import type { IPdfTextExtractor } from '../../domain/repositories/IPdfTextExtractor';
import type { IAssistantConversationRepository } from '../../domain/repositories/IAssistantConversationRepository';
import type { IAgentAuthRequestRepository } from '../../domain/repositories/IAgentAuthRequestRepository';
import type { IUserRepository } from '../../domain/repositories/IUserRepository';
import { FirebaseWorkflowDefinitionRepository } from '../../data/repositories/FirebaseWorkflowDefinitionRepository';
import { FirebaseWorkflowClockRepository } from '../../data/repositories/FirebaseWorkflowClockRepository';
import type { WorkflowClockDeps } from '../../domain/services/workflowClock';
import { dateReachedOnSave, workflowClockGiveUpText } from '../../domain/services/workflowClock';
import { resumeWorkflowExecution } from '../../domain/services/workflowSuspension';
import { FirestoreWorkflowTaskRepository } from '../../data/repositories/FirestoreWorkflowTaskRepository';
import { FirestoreReportDefinitionReader } from '../../data/repositories/FirestoreReportDefinitionReader';
import { FirestoreReportSnapshotRepository } from '../../data/repositories/FirestoreReportSnapshotRepository';
import { reportTableToPdf } from '../../data/services/document/reportTableToPdf';
import { makeQueryPage } from '../workflow/query/pagedLoopQuery';
import { makeExtensionStepResolver } from '../../domain/services/extensionSteps';
import { FirestoreWorkflowVersionRepository } from '../../data/repositories/FirestoreWorkflowVersionRepository';
import { entityDateFieldKeys, eventEntity } from '../../domain/schema/eventCatalog';
import { dateReachedEventName } from '../../domain/schema/workflowClock';
import { FirebaseWorkflowExecutionRepository } from '../../data/repositories/FirebaseWorkflowExecutionRepository';
import type { IWorkflowDefinitionRepository } from '../../domain/repositories/IWorkflowDefinitionRepository';
import type { IWorkflowExecutionRepository } from '../../domain/repositories/IWorkflowExecutionRepository';
import type { IExecutionHistoryRetention } from '../../domain/repositories/IExecutionHistoryRetention';
import { makeRunWorkflowsForEventUseCase } from '../../domain/usecases/RunWorkflowsForEventUseCase';
import type { RunWorkflowsForEventUseCase } from '../../domain/usecases/RunWorkflowsForEventUseCase';
import { makeRunCalledWorkflowUseCase } from '../../domain/usecases/RunCalledWorkflowUseCase';
import type { RunCalledWorkflowUseCase } from '../../domain/usecases/RunCalledWorkflowUseCase';
import type { WorkflowServices } from '../../domain/entities/WorkflowContext';
import { stepRegistry } from '../../domain/engine/StepRegistry';
import { capabilityProvidersOf, registerStepsFromPlugins } from '../workflow/loadWorkflowPlugins';
import { WorkflowContextHydrator } from '../../domain/engine/WorkflowContextHydrator';
import { FirestoreWorkflowRecordFetcher } from '../../data/services/FirestoreWorkflowRecordFetcher';
import { FirestoreWorkflowQueryRepository } from '../../data/services/FirestoreWorkflowQueryRepository';
import { FirestoreWorkflowMutationRepository } from '../../data/services/FirestoreWorkflowMutationRepository';
import { FirebaseScriptRepository } from '../../data/repositories/FirebaseScriptRepository';
import { ScreenDefinitionCache } from '../../data/services/ScreenDefinitionCache';
import type { AggregateLiveDeps } from '../../domain/services/recomputeAggregates';
import { FirebaseAggregateSettlementRepository } from '../../data/repositories/FirebaseAggregateSettlementRepository';
import type { AggregateBackfillDeps } from '../../domain/services/aggregateBackfill';
import { FirebaseAggregateBackfillRepository } from '../../data/repositories/FirebaseAggregateBackfillRepository';
import { FirebaseRollupRepository } from '../../data/repositories/FirebaseRollupRepository';
import type { RollupLedgerDeps } from '../../domain/services/rollupLedger';
import type { RollupBackfillDeps } from '../../domain/services/rollupBackfill';
import { ROLLUP_BACKFILL_COLLECTION } from '../../domain/schema/rollupSpec';
import { FirebaseRecordSearchRepository } from '../../data/repositories/FirebaseRecordSearchRepository';
import type { RecordSearchDeps } from '../../domain/services/recordSearchEngine';
import type { VisibilityRootDeps } from '../../domain/services/visibilityRootBackfill';
import { FirebaseVisibilityRootRepository } from '../../data/repositories/FirebaseVisibilityRootRepository';
import type { RecordCreatedAtDeps } from '../../domain/services/recordCreatedAt';
import { FirebaseRecordCreatedAtRepository } from '../../data/repositories/FirebaseRecordCreatedAtRepository';
import type { ScreenSeedDeps } from '../../domain/services/screenSeeds';
import { FirebaseScreenSeedRepository } from '../../data/repositories/FirebaseScreenSeedRepository';
import { makeScreenSeedWriter } from '../screenSeeds/screenSeedWriter';
import { EXTENSION_SEEDS_COLLECTION } from '../../domain/schema/screenSeed';
import { catalogWithFallback, translate } from '../../domain/schema/i18n/messages';
import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import { packageMessageCatalog } from '../../domain/schema/i18n/extensionPoints';
import type { Contribution } from '../../domain/schema/plugin/contribution';
import { agentCatalog } from '../agent/agentMessages';
import { DEFAULT_LOCALE } from '../../domain/schema/i18n/localeNegotiation';
import type { SchemaContext } from '../../domain/schema/pathResolver';
import { AGGREGATE_ENGINE_ACTOR } from '../../domain/schema/aggregateBackfill';
import type { RecordKeyAdoptionDeps } from '../../domain/services/recordKeyAdoption';
import { FirebaseRecordKeyAdoptionRepository } from '../../data/repositories/FirebaseRecordKeyAdoptionRepository';
import { tenantTimeZone } from '../settings/tenantTimeZone';
import {
  ContactTicketKeyStore,
  FirestoreNotificationAppearance,
  FirestoreNotificationContactLog,
  FirestoreNotificationDirectory,
  FirestoreNotificationDispatchLog,
  FirestoreNotificationEmailConfigRepository,
  FirestoreNotificationInboxRepository,
  FirestoreNotificationSmsConfigRepository,
} from '../../data/repositories/FirestoreNotificationRepositories';
import { HttpSmsTransport } from '../../data/services/HttpSmsTransport';
import { SmtpEmailTransport, StandardWebPushSender, VapidKeyStore } from '../../data/services/NotificationTransports';
import type {
  INotificationContactLog,
  INotificationEmailConfigRepository,
  INotificationSmsConfigRepository,
  ISmsTransport,
} from '../../domain/repositories/INotificationDelivery';
import { makeNotificationOptOutUseCase } from '../../domain/usecases/NotificationOptOutUseCase';
import type { NotificationOptOutUseCase } from '../../domain/usecases/NotificationOptOutUseCase';
import { makeDispatchNotificationUseCase } from '../../domain/usecases/DispatchNotificationUseCase';
import { makeResolvePortalGuestsUseCase } from '../../domain/usecases/ResolvePortalGuestsUseCase';
import type { DispatchNotificationUseCase } from '../../domain/usecases/DispatchNotificationUseCase';
import { makeNotificationTextCatalog } from '../notifications/notificationTextCatalog';
import type { IRecordDocumentWriter } from '../../domain/repositories/IRecordDocumentWriter';
import { FirebaseRecordDocumentWriter } from '../../data/services/FirebaseRecordDocumentWriter';
import type { IRecordDocumentLinks } from '../../domain/repositories/IRecordDocumentLinks';
import { FirebaseRecordDocumentLinks } from '../../data/services/FirebaseRecordDocumentLinks';
import type { IRecordDocumentHasher } from '../../domain/repositories/IRecordDocumentHasher';
import { FirebaseRecordDocumentHasher } from '../../data/services/FirebaseRecordDocumentHasher';
import type { IDownloadWriter } from '../../domain/repositories/IDownloadWriter';
import { FirebaseDownloadWriter } from '../../data/services/FirebaseDownloadWriter';
import { downloadPolicyOf } from '../../domain/schema/document/documentDownloads';
import { FirebaseDownloadStore } from '../../data/services/FirebaseDownloadStore';
import type { AttachDownloadToRecordUseCase } from '../../domain/usecases/AttachDownloadToRecordUseCase';
import { makeAttachDownloadToRecordUseCase } from '../../domain/usecases/AttachDownloadToRecordUseCase';
import { FirestoreDocumentTemplateSource } from '../../data/services/FirestoreDocumentTemplateSource';
import { TemplateDocumentRenderer } from '../../data/services/document/TemplateDocumentRenderer';
import { WorkflowDocumentRecordReader } from '../document/WorkflowDocumentRecordReader';
import { makeRenderDocumentUseCase } from '../../domain/usecases/RenderDocumentUseCase';
import { makeShareRecordDocumentsUseCase } from '../../domain/usecases/ShareRecordDocumentsUseCase';
import type { PortalAccessStepServices } from '../workflow/steps/PortalAccessSteps';
import type { ShareRecordDocumentsUseCase } from '../../domain/usecases/ShareRecordDocumentsUseCase';
import type { IRecordDocumentSharing } from '../../domain/repositories/IRecordDocumentSharing';
import { FirebaseRecordDocumentSharing } from '../../data/services/FirebaseRecordDocumentSharing';
import type { RenderDocumentUseCase } from '../../domain/usecases/RenderDocumentUseCase';
import { configuredLocale, preferredLocale, settingsValuesOf } from '../../domain/services/tenantSettings';
import { notifyRecordKeyConflicts } from '../recordKeys/recordKeyConflictNotifier';
import { createHash } from 'node:crypto';
import { getStorage } from 'firebase-admin/storage';
import type { IAuditRetentionRepository } from '../../domain/repositories/IAuditRetentionRepository';
import { FirestoreAuditRetentionRepository } from '../../data/repositories/FirestoreAuditRetentionRepository';
import { FirestoreAuditLogDaySource } from '../../data/repositories/FirestoreAuditLogDaySource';
import { GcsAuditArchiveStore } from '../../data/services/GcsAuditArchiveStore';
import type { IAuditArchiveStore } from '../../domain/repositories/IAuditArchiveStore';
import { makeExportAuditArchiveUseCase } from '../../domain/usecases/ExportAuditArchiveUseCase';
import type { ExportAuditArchiveUseCase } from '../../domain/usecases/ExportAuditArchiveUseCase';
import { makeManageAuditArchiveUseCase } from '../../domain/usecases/ManageAuditArchiveUseCase';
import type { ManageAuditArchiveUseCase } from '../../domain/usecases/ManageAuditArchiveUseCase';
import { makeAuditRetentionDaysOf } from '../settings/auditRetentionDays';
import { AUDIT_ARCHIVE_BUCKET } from '../settings/auditArchiveBucket';
import { createHmac, randomBytes } from 'node:crypto';
import type { IMfaFactorRepository } from '../../domain/repositories/IMfaFactorRepository';
import type { IMemberMfaPolicyRepository } from '../../domain/repositories/IMemberMfaPolicyRepository';
import {
  FirebaseMfaSessionMinter,
  FirestoreMemberMfaPolicyRepository,
  FirestoreMfaFactorRepository,
} from '../../data/repositories/FirestoreMemberMfaRepositories';
import { makeManageMemberMfaUseCase, makeSecondFactorUseCase } from '../../domain/usecases/MemberMfaUseCases';
import type { ManageMemberMfaUseCase, SecondFactorUseCase } from '../../domain/usecases/MemberMfaUseCases';
import { FirebaseRegistrationRepository } from '../../data/repositories/FirebaseRegistrationRepository';
import { FirebasePlanRepository } from '../../data/repositories/FirebasePlanRepository';
import { makeResumeDefaultExtensionsOnboardingUseCase } from '../../domain/usecases/ResumeDefaultExtensionsOnboardingUseCase';
import type { ResumeDefaultExtensionsOnboardingUseCase } from '../../domain/usecases/ResumeDefaultExtensionsOnboardingUseCase';
import { AdminDefaultExtensionsOnboardingRepository } from '../../data/repositories/extensionInstall/AdminDefaultExtensionsOnboardingRepository';
import type { IPlanRepository } from '../../domain/repositories/IPlanRepository';
import { makeCreateOrganizationUseCase } from '../../domain/usecases/CreateOrganizationUseCase';
import type { CreateOrganizationUseCase } from '../../domain/usecases/CreateOrganizationUseCase';
import { makeTransferOrganizationOwnershipUseCase } from '../../domain/usecases/TransferOrganizationOwnershipUseCase';
import type { TransferOrganizationOwnershipUseCase } from '../../domain/usecases/TransferOrganizationOwnershipUseCase';
import { makeSetOrganizationSuspendedUseCase } from '../../domain/usecases/SetOrganizationSuspendedUseCase';
import type { SetOrganizationSuspendedUseCase } from '../../domain/usecases/SetOrganizationSuspendedUseCase';
import { makeSetUserDisabledUseCase } from '../../domain/usecases/SetUserDisabledUseCase';
import type { SetUserDisabledUseCase } from '../../domain/usecases/SetUserDisabledUseCase';
import { FirebaseAccountSignInSwitch } from '../../data/services/FirebaseAccountSignInSwitch';
import { makeDeleteOrganizationUseCase } from '../../domain/usecases/DeleteOrganizationUseCase';
import type { DeleteOrganizationUseCase } from '../../domain/usecases/DeleteOrganizationUseCase';
import { makeSweepDeletedOrganizationsUseCase } from '../../domain/usecases/SweepDeletedOrganizationsUseCase';
import type { SweepDeletedOrganizationsUseCase } from '../../domain/usecases/SweepDeletedOrganizationsUseCase';
import { FirebaseOrganizationEraser } from '../../data/services/FirebaseOrganizationEraser';
import { makeDeleteUserAccountUseCase } from '../../domain/usecases/DeleteUserAccountUseCase';
import type { DeleteUserAccountUseCase } from '../../domain/usecases/DeleteUserAccountUseCase';
import { FirebaseAccountEraser } from '../../data/services/FirebaseAccountEraser';
import { SafeHttpClient } from '../http/SafeHttpClient';
import { FirestoreHttpCredentialRepository } from '../../data/repositories/FirestoreHttpCredentialRepository';
import { FirestoreHttpDispatchRepository } from '../../data/repositories/FirestoreHttpDispatchRepository';
import type { IHttpDispatchRepository } from '../../domain/repositories/IHttpDispatchRepository';
import { FirestoreMailboxRepository } from '../../data/repositories/FirestoreMailboxRepository';
import type { IMailboxRepository } from '../../domain/repositories/IMailboxRepository';
import { ImapMailReader } from '../../data/services/ImapMailReader';
import type { IMailReader } from '../../domain/repositories/IMailReader';
import { StorageMailRawStore } from '../../data/services/StorageMailRawStore';
import type { IMailRawStore } from '../../domain/repositories/IMailRawStore';
import { makeSaveMailAttachmentUseCase } from '../../domain/usecases/SaveMailAttachmentUseCase';
import { makeReadRecordDocumentUseCase } from '../../domain/usecases/ReadRecordDocumentUseCase';
import { FirebaseRecordDocumentStore } from '../../data/services/FirebaseRecordDocumentStore';
import { PdfjsTextExtractor } from '../../data/services/PdfjsTextExtractor';
import { parseMailAttachments } from '../../data/services/mailParsing';
import type { HttpDeliveryDeps } from '../../domain/services/httpDelivery';
import { makeDeliverHttpDispatchUseCase, type DeliverHttpDispatchUseCase } from '../../domain/usecases/DeliverHttpDispatchUseCase';
import { officeSetting } from '../settings/officeSettings';
import { asStringList, HTTP_ALLOWED_HOSTS_PROPERTY, HTTP_ALLOWED_PORTS_PROPERTY } from '../../domain/schema/httpRequestSpec';

class DIContainer {
  private static instance: DIContainer;

  private aiProviders: IAIProviderService[];
  private aiChatProviders: IAIChatProviderService[];
  private portalRepo?: IPortalRepository;
  private portalIdentityRepo?: IPortalIdentityRepository;
  private portalIdentityConfigRepo?: IPortalIdentityConfigRepository;
  /** Um por instância: guarda a descoberta e as chaves dos provedores entre as entradas. */
  private oidcClient?: IOidcClient;
  private projectPortalRecordUC?: ProjectPortalRecordUseCase;
  private httpDeliveryDeps?: HttpDeliveryDeps;
  private httpDispatchRepository?: IHttpDispatchRepository;
  private mailboxRepository?: IMailboxRepository;
  private mailReader?: IMailReader;
  private mailRawStore?: IMailRawStore;
  private deliverHttpDispatchUC?: DeliverHttpDispatchUseCase;
  private aiConnectionRepo?: IAIConnectionRepository;
  private permissionCatalogCache?: PermissionCatalogCache;
  private materializeMemberPermissionsUC?: MaterializeMemberPermissionsUseCase;
  private memberMfaPolicyRepo?: IMemberMfaPolicyRepository;
  private planRepo?: IPlanRepository;
  private mfaFactorRepo?: IMfaFactorRepository;
  private tenantRepo?: ITenantRepository;
  private tenantSettingsRepo?: ITenantSettingsRepository;
  private auditLogRepo?: IAuditLogRepository;
  private auditRetentionRepo?: IAuditRetentionRepository;
  private auditArchiveStore?: IAuditArchiveStore;
  private userProfileLookupService?: IUserProfileLookupService;
  private fkNameEnricherService?: IFkNameEnricherService;
  private createAuditLogUC?: CreateAuditLogUseCase;
  private logClientErrorUC?: LogClientErrorUseCase;
  private getDefaultAICredentialsUC?: GetDefaultAICredentialsUseCase;
  private callAIAnalysisUC?: CallAIAnalysisUseCase;
  private callAIUC?: CallAIUseCase;
  private getUserInfoUC?: GetUserInfoUseCase;
  private checkNicknameAvailabilityUC?: CheckNicknameAvailabilityUseCase;
  private claimNicknameUC?: ClaimNicknameUseCase;
  private tenantMemberRepo?: ITenantMemberRepository;
  private agentGrantRepo?: IAgentGrantRepository;
  private agentSkillSource?: IAgentSkillSource;
  private assistantConversationRepo?: IAssistantConversationRepository;
  private assistantUploadStore?: IAssistantUploadStore;
  private pdfTextExtractor?: IPdfTextExtractor;

  private agentAuthRequestRepo?: IAgentAuthRequestRepository;
  private installedExtensionCache?: InstalledExtensionCache;
  private businessCalendarLoader?: BusinessCalendarLoader;
  private addTenantMemberUC?: AddTenantMemberUseCase;
  private removeTenantMemberUC?: RemoveTenantMemberUseCase;
  private userRepo?: IUserRepository;
  private bootstrapUserUC?: BootstrapUserUseCase;
  private workflowDefinitionRepo?: IWorkflowDefinitionRepository;
  private workflowExecutionRepo?: IWorkflowExecutionRepository;
  private runWorkflowsForEventUC?: RunWorkflowsForEventUseCase;
  private runCalledWorkflowUC?: RunCalledWorkflowUseCase;
  private screenDefinitionCache?: ScreenDefinitionCache;
  private aggregateRecomputeDeps?: AggregateLiveDeps;
  private aggregateBackfillDeps?: AggregateBackfillDeps;
  private rollupLedgerDeps?: RollupLedgerDeps;
  private rollupBackfillDeps?: RollupBackfillDeps;
  private recordSearchDeps?: RecordSearchDeps;
  private visibilityRootDeps?: VisibilityRootDeps;
  private recordCreatedAtDeps?: RecordCreatedAtDeps;
  private screenSeedDeps?: ScreenSeedDeps;
  private recordKeyAdoptionDeps?: RecordKeyAdoptionDeps;
  private workflowClockDeps?: WorkflowClockDeps;
  private workflowContextHydrator?: WorkflowContextHydrator;
  private notificationEmailConfigRepo?: INotificationEmailConfigRepository;
  private notificationSmsConfigRepo?: INotificationSmsConfigRepository;
  private notificationContactLog?: INotificationContactLog;
  private conversationTransport?: IConversationTransport;
  private conversationChannelRepo?: IConversationChannelRepository;
  private conversationMediaStore?: IConversationMediaStore;
  private conversationRepo?: IConversationRepository;
  private smsTransport?: ISmsTransport;
  private vapidKeyStore?: VapidKeyStore;
  private dispatchNotificationUC?: DispatchNotificationUseCase;
  private recordDocumentWriter?: IRecordDocumentWriter;
  private recordDocumentLinks?: IRecordDocumentLinks;
  private portalViewMarks?: IPortalViewMarks;
  private recordDocumentHasher?: IRecordDocumentHasher;
  private downloadWriter?: IDownloadWriter;
  private attachDownloadUC?: AttachDownloadToRecordUseCase;
  private renderDocumentUC?: RenderDocumentUseCase;
  private recordDocumentSharing?: IRecordDocumentSharing;
  private workflowStepsRegistered = false;
  private extensionStatsRepo?: IExtensionStatsRepository;
  private recountExtensionInstallsUC?: RecountExtensionInstallsUseCase;
  private recountExtensionRatingsUC?: RecountExtensionRatingsUseCase;

  private constructor() {
    this.aiProviders = capabilityProvidersOf<IAIProviderService>('ai.completion');
    this.aiChatProviders = capabilityProvidersOf<IAIChatProviderService>('ai.chat');
  }

  static getInstance(): DIContainer {
    if (!DIContainer.instance) {
      DIContainer.instance = new DIContainer();
    }
    return DIContainer.instance;
  }

  getDefaultAICredentialsUseCase(): GetDefaultAICredentialsUseCase {
    if (!this.getDefaultAICredentialsUC) {
      const db = getDb();
      const aiConnectionRepo = new FirebaseAIConnectionRepository(db);
      const tenantMemberRepo = new FirebaseTenantMemberRepository(db);
      this.getDefaultAICredentialsUC = makeGetDefaultAICredentialsUseCase(aiConnectionRepo, tenantMemberRepo);
    }
    return this.getDefaultAICredentialsUC;
  }

  getCallAIAnalysisUseCase(): CallAIAnalysisUseCase {
    if (!this.callAIAnalysisUC) {
      this.callAIAnalysisUC = makeCallAIAnalysisUseCase(this.aiProviders);
    }
    return this.callAIAnalysisUC;
  }

  /** O provedor de conversa da conexão, ou `null` quando nenhum plugin instalado sabe conversar com ela. */
  getAIChatProvider(provider: string): IAIChatProviderService | null {
    return this.aiChatProviders.find((candidate) => candidate.canHandle(provider)) ?? null;
  }

  getCallAIUseCase(): CallAIUseCase {
    if (!this.callAIUC) {
      this.callAIUC = makeCallAIUseCase(this.aiProviders);
    }
    return this.callAIUC;
  }

  getUserRepository(): IUserRepository {
    if (!this.userRepo) {
      this.userRepo = new FirebaseUserRepository(getDb());
    }
    return this.userRepo;
  }

  getUserInfoUseCase(): GetUserInfoUseCase {
    if (!this.getUserInfoUC) {
      this.getUserInfoUC = makeGetUserInfoUseCase(this.getUserRepository());
    }
    return this.getUserInfoUC;
  }

  getBootstrapUserUseCase(): BootstrapUserUseCase {
    if (!this.bootstrapUserUC) {
      this.bootstrapUserUC = makeBootstrapUserUseCase(
        this.getUserRepository(),
        this.getTenantRepository(),
        Math.random,
        this.getPortalRepository(),
        new FirebaseRegistrationRepository(getDb(), getAuth()),
        this.getStageOfficeDefaultsUseCase(),
        this.getPlanRepository(),
      );
    }
    return this.bootstrapUserUC;
  }

  getStageOfficeDefaultsUseCase(): StageOfficeDefaultsUseCase {
    return makeStageOfficeDefaultsUseCase({
      defaults: new FirebaseOfficeDefaultsRepository(getDb()),
      logger: { error: (message: string) => console.error(message) },
    });
  }

  getPortalRepository(): IPortalRepository {
    if (!this.portalRepo) {
      this.portalRepo = new FirebasePortalRepository(getDb());
    }
    return this.portalRepo;
  }

  getProjectPortalRecordUseCase(): ProjectPortalRecordUseCase {
    if (!this.projectPortalRecordUC) {
      this.projectPortalRecordUC = makeProjectPortalRecordUseCase(this.getPortalRepository(), this.getRecordDocumentLinks());
    }
    return this.projectPortalRecordUC;
  }

  getProjectPortalDocumentUseCase(): ProjectPortalDocumentUseCase {
    return makeProjectPortalDocumentUseCase(this.getPortalRepository(), this.getRecordDocumentLinks());
  }

  getRefreshPortalAudienceUseCase(): RefreshPortalAudienceUseCase {
    return makeRefreshPortalAudienceUseCase(this.getPortalRepository());
  }

  getRefreshPortalReferenceLabelsUseCase(): RefreshPortalReferenceLabelsUseCase {
    return makeRefreshPortalReferenceLabelsUseCase(
      this.getPortalRepository(),
      this.getProjectPortalRecordUseCase(),
      this.getStartPortalReprojectionUseCase(),
    );
  }

  getStartPortalReprojectionUseCase(): StartPortalReprojectionUseCase {
    return makeStartPortalReprojectionUseCase(this.getPortalRepository());
  }

  getRunPortalReprojectionRoundUseCase(): RunPortalReprojectionRoundUseCase {
    return makeRunPortalReprojectionRoundUseCase(this.getPortalRepository(), this.getProjectPortalRecordUseCase());
  }

  getNudgePortalReprojectionsUseCase(): NudgePortalReprojectionsUseCase {
    return makeNudgePortalReprojectionsUseCase(this.getPortalRepository());
  }

  getEnsurePortalProjectionRevisionUseCase(): EnsurePortalProjectionRevisionUseCase {
    return makeEnsurePortalProjectionRevisionUseCase(this.getPortalRepository());
  }

  /** A mesma porta para o convite da tela e o da automação — é o que torna os dois indistinguíveis. */
  private getPortalAccessDeps(): PortalAccessDeps {
    return {
      repo: this.getPortalRepository(),
      accounts: new FirebasePortalAccountService(getAuth()),
      audit: makePortalAccessAudit(this.getCreateAuditLogUseCase()),
      quota: new FirebasePortalInviteQuota(getDb()),
      now: () => new Date(),
      identity: this.getPortalIdentityRepository(),
      signIn: this.getPortalIdentityConfigRepository(),
    };
  }

  getPortalIdentityRepository(): IPortalIdentityRepository {
    if (!this.portalIdentityRepo) this.portalIdentityRepo = new FirebasePortalIdentityRepository(getDb());
    return this.portalIdentityRepo;
  }

  getPortalIdentityConfigRepository(): IPortalIdentityConfigRepository {
    if (!this.portalIdentityConfigRepo) this.portalIdentityConfigRepo = new FirebasePortalIdentityConfigRepository(getDb());
    return this.portalIdentityConfigRepo;
  }

  private getOidcClient(): IOidcClient {
    if (!this.oidcClient) this.oidcClient = new FetchOidcClient();
    return this.oidcClient;
  }

  getPortalSignInOptionsUseCase(): GetPortalSignInOptionsUseCase {
    return makeGetPortalSignInOptionsUseCase(this.getPortalIdentityConfigRepository());
  }

  getStartPortalSignInUseCase(): StartPortalSignInUseCase {
    return makeStartPortalSignInUseCase({
      config: this.getPortalIdentityConfigRepository(),
      requests: new FirebasePortalSignInRequestRepository(getDb()),
      oidc: this.getOidcClient(),
      now: () => new Date(),
    });
  }

  getCompletePortalSignInUseCase(log: (message: string, detail: Record<string, unknown>) => void): CompletePortalSignInUseCase {
    return makeCompletePortalSignInUseCase({
      config: this.getPortalIdentityConfigRepository(),
      requests: new FirebasePortalSignInRequestRepository(getDb()),
      oidc: this.getOidcClient(),
      identity: this.getPortalIdentityRepository(),
      accounts: new FirebasePortalIdentityAccountService(getAuth()),
      audit: makePortalSignInAudit(this.getCreateAuditLogUseCase()),
      tenantName: async (tenantId) => (await this.getTenantRepository().getById(tenantId))?.name ?? '',
      now: () => new Date(),
      log,
    });
  }

  getManagePortalSignInUseCase(): ManagePortalSignInUseCase {
    return makeManagePortalSignInUseCase({
      config: this.getPortalIdentityConfigRepository(),
      identity: this.getPortalIdentityRepository(),
      oidc: this.getOidcClient(),
    });
  }

  getInvitePortalUserUseCase(): InvitePortalUserUseCase {
    return makeInvitePortalUserUseCase(this.getPortalAccessDeps());
  }

  getRevokePortalUserUseCase(): RevokePortalUserUseCase {
    return makeRevokePortalUserUseCase(this.getPortalAccessDeps());
  }

  /** O que os passos `portal-invite` e `portal-revoke` usam — os dois casos de uso acima, e o aviso. */
  getPortalAccessStepServices(): PortalAccessStepServices {
    return {
      invite: this.getInvitePortalUserUseCase(),
      revoke: this.getRevokePortalUserUseCase(),
      dispatchNotification: this.getDispatchNotificationUseCase(),
      tenantName: async (tenantId) => (await this.getTenantRepository().getById(tenantId))?.name ?? '',
      officeLocale: async (tenantId) =>
        configuredLocale({}, await this.getTenantSettingsRepository().getTenantValues(tenantId)) ?? undefined,
    };
  }

  getPortalDocumentUrlUseCase(): GetPortalDocumentUrlUseCase {
    return makeGetPortalDocumentUrlUseCase(this.getPortalRepository(), this.getRecordDocumentLinks(), undefined, this.getTrackPortalView());
  }

  getRecordPortalViewUseCase(): RecordPortalViewUseCase {
    return makeRecordPortalViewUseCase(this.getPortalRepository(), this.getTrackPortalView());
  }

  getListPortalRecordActionsUseCase(): ListPortalRecordActionsUseCase {
    return makeListPortalRecordActionsUseCase(this.getPortalRepository());
  }

  getRunPortalRecordActionUseCase(): RunPortalRecordActionUseCase {
    return makeRunPortalRecordActionUseCase(this.getPortalRepository(), portalActionRunner);
  }

  /** O registro das aberturas pelo portal (`portal.trackViews`): a marca da janela, a Auditoria e o evento. */
  getTrackPortalView(): TrackPortalView {
    if (!this.portalViewMarks) this.portalViewMarks = new FirebasePortalViewMarks();
    return makeTrackPortalView({ marks: this.portalViewMarks, record: portalViewRecorder });
  }

  getRecordDocumentLinks(): IRecordDocumentLinks {
    if (!this.recordDocumentLinks) this.recordDocumentLinks = new FirebaseRecordDocumentLinks();
    return this.recordDocumentLinks;
  }

  getUpdatePortalRecordUseCase(): UpdatePortalRecordUseCase {
    return makeUpdatePortalRecordUseCase(this.getPortalRepository(), portalRecordWriter, portalActivityNotifier);
  }

  getSubmitPortalRecordUseCase(): SubmitPortalRecordUseCase {
    return makeSubmitPortalRecordUseCase(this.getPortalRepository(), portalRecordWriter, portalActivityNotifier);
  }

  getListPortalCreateTargetsUseCase(): ListPortalCreateTargetsUseCase {
    return makeListPortalCreateTargetsUseCase(this.getPortalRepository());
  }

  getAttachPortalDocumentUseCase(documentTypes: AttachPortalDocumentDeps['documentTypes']): AttachPortalDocumentUseCase {
    return makeAttachPortalDocumentUseCase(this.getPortalRepository(), {
      documentTypes,
      // A MESMA porta de anexo do agente e da automação: mesmo caminho no bucket, mesma subcoleção, e
      // a cascata e a auditoria o alcançam sem saber que veio do portal.
      attach: async (file) => this.getRecordDocumentWriter().attach({
        tenantId: file.tenantId,
        physicalCollection: file.collection,
        recordId: file.recordId,
        name: file.name,
        contentType: file.contentType,
        data: file.data,
        type: file.type,
        author: { uid: file.userId, name: file.userName, via: 'portal' },
        portalShared: true,
      }),
    }, portalActivityNotifier);
  }

  getPortalContextUseCase(): GetPortalContextUseCase {
    return makeGetPortalContextUseCase(this.getPortalRepository());
  }

  getCheckNicknameAvailabilityUseCase(): CheckNicknameAvailabilityUseCase {
    if (!this.checkNicknameAvailabilityUC) {
      const db = getDb();
      const nicknameRepo = new FirebaseNicknameRepository(db);
      this.checkNicknameAvailabilityUC = makeCheckNicknameAvailabilityUseCase(nicknameRepo);
    }
    return this.checkNicknameAvailabilityUC;
  }

  getClaimNicknameUseCase(): ClaimNicknameUseCase {
    if (!this.claimNicknameUC) {
      const db = getDb();
      const nicknameRepo = new FirebaseNicknameRepository(db);
      this.claimNicknameUC = makeClaimNicknameUseCase(nicknameRepo);
    }
    return this.claimNicknameUC;
  }

  getAIConnectionRepository(): IAIConnectionRepository {
    if (!this.aiConnectionRepo) {
      const db = getDb();
      this.aiConnectionRepo = new FirebaseAIConnectionRepository(db);
    }
    return this.aiConnectionRepo;
  }

  getExtensionStatsRepository(): IExtensionStatsRepository {
    if (!this.extensionStatsRepo) {
      this.extensionStatsRepo = new FirebaseExtensionStatsRepository(getDb());
    }
    return this.extensionStatsRepo;
  }

  getRecountExtensionInstallsUseCase(): RecountExtensionInstallsUseCase {
    if (!this.recountExtensionInstallsUC) {
      this.recountExtensionInstallsUC = makeRecountExtensionInstallsUseCase(this.getExtensionStatsRepository());
    }
    return this.recountExtensionInstallsUC;
  }

  getRecountExtensionRatingsUseCase(): RecountExtensionRatingsUseCase {
    if (!this.recountExtensionRatingsUC) {
      this.recountExtensionRatingsUC = makeRecountExtensionRatingsUseCase(this.getExtensionStatsRepository());
    }
    return this.recountExtensionRatingsUC;
  }

  getTenantRepository(): ITenantRepository {
    if (!this.tenantRepo) {
      this.tenantRepo = new FirebaseTenantRepository(getDb());
    }
    return this.tenantRepo;
  }

  getTenantSettingsRepository(): ITenantSettingsRepository {
    if (!this.tenantSettingsRepo) {
      this.tenantSettingsRepo = new FirebaseTenantSettingsRepository(getDb());
    }
    return this.tenantSettingsRepo;
  }

  getTenantMemberRepository(): ITenantMemberRepository {
    if (!this.tenantMemberRepo) {
      this.tenantMemberRepo = new FirebaseTenantMemberRepository(getDb());
    }
    return this.tenantMemberRepo;
  }

  getInstalledExtensionCache(): InstalledExtensionCache {
    if (!this.installedExtensionCache) {
      this.installedExtensionCache = new InstalledExtensionCache(getDb());
    }
    return this.installedExtensionCache;
  }

  getBusinessCalendarLoader(): BusinessCalendarLoader {
    if (!this.businessCalendarLoader) {
      this.businessCalendarLoader = new BusinessCalendarLoader(getDb(), (tenantId) =>
        this.getInstalledExtensionCache().businessCalendarCollections(tenantId),
      );
    }
    return this.businessCalendarLoader;
  }

  getAgentGrantRepository(): IAgentGrantRepository {
    if (!this.agentGrantRepo) {
      this.agentGrantRepo = new FirebaseAgentGrantRepository(getDb());
    }
    return this.agentGrantRepo;
  }

  getAgentSkillVersionStore(): FirestoreAgentSkillVersionStore {
    return new FirestoreAgentSkillVersionStore(getDb());
  }

  getAgentSkillSource(): IAgentSkillSource {
    this.agentSkillSource ??= new FirebaseAgentSkillSource(getDb());
    return this.agentSkillSource;
  }

  getAssistantUploadStore(): IAssistantUploadStore {
    this.assistantUploadStore ??= new FirebaseAssistantUploadStore(getBucket);
    return this.assistantUploadStore;
  }

  getPdfTextExtractor(): IPdfTextExtractor {
    this.pdfTextExtractor ??= new PdfjsTextExtractor();
    return this.pdfTextExtractor;
  }

  getAssistantConversationRepository(): IAssistantConversationRepository {
    if (!this.assistantConversationRepo) {
      this.assistantConversationRepo = new FirebaseAssistantConversationRepository(getDb());
    }
    return this.assistantConversationRepo;
  }

  getAgentAuthRequestRepository(): IAgentAuthRequestRepository {
    if (!this.agentAuthRequestRepo) {
      this.agentAuthRequestRepo = new FirebaseAgentAuthRequestRepository(getDb());
    }
    return this.agentAuthRequestRepo;
  }

  getAddTenantMemberUseCase(): AddTenantMemberUseCase {
    if (!this.addTenantMemberUC) {
      this.addTenantMemberUC = makeAddTenantMemberUseCase(
        this.getTenantRepository(),
        this.getTenantMemberRepository(),
        this.getUserRepository(),
      );
    }
    return this.addTenantMemberUC;
  }

  getRemoveTenantMemberUseCase(): RemoveTenantMemberUseCase {
    if (!this.removeTenantMemberUC) {
      this.removeTenantMemberUC = makeRemoveTenantMemberUseCase(
        this.getTenantRepository(),
        this.getTenantMemberRepository(),
        this.getUserRepository(),
      );
    }
    return this.removeTenantMemberUC;
  }

  getAuditLogRepository(): IAuditLogRepository {
    if (!this.auditLogRepo) {
      this.auditLogRepo = new FirebaseAuditLogRepository(
        getDb(),
        makeAuditRetentionDaysOf(() => this.getAuditRetentionRepository(), (message, detail) => console.warn(message, detail)),
      );
    }
    return this.auditLogRepo;
  }

  getAuditRetentionRepository(): IAuditRetentionRepository {
    if (!this.auditRetentionRepo) this.auditRetentionRepo = new FirestoreAuditRetentionRepository(getDb());
    return this.auditRetentionRepo;
  }

  getAuditArchiveStore(): IAuditArchiveStore {
    if (!this.auditArchiveStore) {
      this.auditArchiveStore = new GcsAuditArchiveStore(AUDIT_ARCHIVE_BUCKET.value(), (name) => getStorage().bucket(name));
    }
    return this.auditArchiveStore;
  }

  private auditArchiveDeps() {
    return {
      retention: this.getAuditRetentionRepository(),
      store: this.getAuditArchiveStore(),
      sha256: (text: string) => createHash('sha256').update(text, 'utf8').digest('hex'),
      now: () => new Date(),
      audit: this.getCreateAuditLogUseCase(),
      dispatch: this.getDispatchNotificationUseCase(),
      warn: (message: string, detail?: unknown) => console.warn(message, detail),
    };
  }

  getExportAuditArchiveUseCase(): ExportAuditArchiveUseCase {
    return makeExportAuditArchiveUseCase({ ...this.auditArchiveDeps(), logs: new FirestoreAuditLogDaySource(getDb()) });
  }

  getManageAuditArchiveUseCase(): ManageAuditArchiveUseCase {
    return makeManageAuditArchiveUseCase(this.auditArchiveDeps());
  }

  getUserProfileLookupService(): IUserProfileLookupService {
    if (!this.userProfileLookupService) {
      this.userProfileLookupService = new UserProfileLookupService(getDb());
    }
    return this.userProfileLookupService;
  }

  getFkNameEnricherService(): IFkNameEnricherService {
    if (!this.fkNameEnricherService) {
      this.fkNameEnricherService = new FkNameEnricherService(getDb(), this.getScreenDefinitionCache());
    }
    return this.fkNameEnricherService;
  }

  getCreateAuditLogUseCase(): CreateAuditLogUseCase {
    if (!this.createAuditLogUC) {
      this.createAuditLogUC = makeCreateAuditLogUseCase(this.getAuditLogRepository());
    }
    return this.createAuditLogUC;
  }

  getLogClientErrorUseCase(): LogClientErrorUseCase {
    if (!this.logClientErrorUC) {
      this.logClientErrorUC = makeLogClientErrorUseCase(
        this.getTenantMemberRepository(),
        this.getUserProfileLookupService(),
        this.getCreateAuditLogUseCase(),
      );
    }
    return this.logClientErrorUC;
  }

  getWorkflowDefinitionRepository(): IWorkflowDefinitionRepository {
    if (!this.workflowDefinitionRepo) {
      this.workflowDefinitionRepo = new FirebaseWorkflowDefinitionRepository(getDb());
    }
    return this.workflowDefinitionRepo;
  }

  getWorkflowExecutionRepository(): IWorkflowExecutionRepository {
    if (!this.workflowExecutionRepo) {
      this.workflowExecutionRepo = new FirebaseWorkflowExecutionRepository(getDb());
    }
    return this.workflowExecutionRepo;
  }

  getExecutionHistoryRetention(): IExecutionHistoryRetention {
    return new FirebaseWorkflowExecutionRepository(getDb());
  }

  getWorkflowServices(): WorkflowServices {
    return {
      logger: {
        info: (message) => console.log(`[workflow] ${message}`),
        warn: (message) => console.warn(`[workflow] ${message}`),
        error: (message) => console.error(`[workflow] ${message}`),
      },
      now: () => new Date(),
      timeZoneOf: tenantTimeZone,
      businessCalendarsOf: (tenantId) => this.getBusinessCalendarLoader().load(tenantId),
      extensionStep: makeExtensionStepResolver({
        stepsOf: (tenantId) => this.getInstalledExtensionCache().extensionSteps(tenantId),
        core: stepRegistry,
      }),
      queryPage: makeQueryPage({
        queryRepository: new FirestoreWorkflowQueryRepository(getDb()),
        fetcher: new FirestoreWorkflowRecordFetcher(getDb()),
        screenProvider: this.getScreenDefinitionCache(),
      }),
    };
  }

  getPermissionCatalogCache(): PermissionCatalogCache {
    if (!this.permissionCatalogCache) {
      this.permissionCatalogCache = new PermissionCatalogCache(getDb());
    }
    return this.permissionCatalogCache;
  }

  getMaterializeMemberPermissionsUseCase(): MaterializeMemberPermissionsUseCase {
    if (!this.materializeMemberPermissionsUC) {
      this.materializeMemberPermissionsUC = makeMaterializeMemberPermissionsUseCase(
        getDb(),
        this.getPermissionCatalogCache(),
        this.getMemberMfaPolicyRepository(),
        this.getPlanRepository(),
      );
    }
    return this.materializeMemberPermissionsUC;
  }

  getApplyAccessUpgradesUseCase(): ApplyAccessUpgradesUseCase {
    return makeApplyAccessUpgradesUseCase(getDb(), this.getPermissionCatalogCache(), this.getCreateAuditLogUseCase());
  }

  getApplyPlanAccessUpgradesUseCase(): ApplyPlanAccessUpgradesUseCase {
    return makeApplyPlanAccessUpgradesUseCase(getDb());
  }

  getResumeDefaultExtensionsOnboardingUseCase(): ResumeDefaultExtensionsOnboardingUseCase {
    return makeResumeDefaultExtensionsOnboardingUseCase({
      onboarding: new AdminDefaultExtensionsOnboardingRepository(getDb()),
    });
  }

  getPlanRepository(): IPlanRepository {
    if (!this.planRepo) this.planRepo = new FirebasePlanRepository(getDb());
    return this.planRepo;
  }

  getMemberMfaPolicyRepository(): IMemberMfaPolicyRepository {
    if (!this.memberMfaPolicyRepo) this.memberMfaPolicyRepo = new FirestoreMemberMfaPolicyRepository(getDb());
    return this.memberMfaPolicyRepo;
  }

  getMfaFactorRepository(): IMfaFactorRepository {
    if (!this.mfaFactorRepo) this.mfaFactorRepo = new FirestoreMfaFactorRepository(getDb());
    return this.mfaFactorRepo;
  }

  getSecondFactorUseCase(): SecondFactorUseCase {
    return makeSecondFactorUseCase({
      factors: this.getMfaFactorRepository(),
      members: this.getTenantMemberRepository(),
      systemAccounts: (userIds) => this.getUserRepository().getSystemAccounts(userIds),
      sessions: new FirebaseMfaSessionMinter(getAuth()),
      hmac: (key, message) => new Uint8Array(createHmac('sha1', key).update(message).digest()),
      random: (size) => new Uint8Array(randomBytes(size)),
      sha256: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
      now: () => new Date(),
      audit: this.getCreateAuditLogUseCase(),
      logger: { error: (message: string) => console.error(`[mfa] ${message}`) },
    });
  }

  getPublishExtensionUseCase(): PublishExtensionUseCase {
    return makePublishExtensionUseCase({
      publications: new FirebaseExtensionPublicationRepository(getDb()),
      sha256: (text) => createHash('sha256').update(text, 'utf8').digest('hex'),
      now: () => new Date(),
    });
  }

  getCreateOrganizationUseCase(): CreateOrganizationUseCase {
    return makeCreateOrganizationUseCase({
      users: this.getUserRepository(),
      tenants: this.getTenantRepository(),
      audit: this.getCreateAuditLogUseCase(),
      random: Math.random,
      officeDefaults: this.getStageOfficeDefaultsUseCase(),
      plans: this.getPlanRepository(),
    });
  }

  getTransferOrganizationOwnershipUseCase(): TransferOrganizationOwnershipUseCase {
    return makeTransferOrganizationOwnershipUseCase({
      tenants: this.getTenantRepository(),
      members: this.getTenantMemberRepository(),
      users: this.getUserRepository(),
      audit: this.getCreateAuditLogUseCase(),
    });
  }

  getSetOrganizationSuspendedUseCase(): SetOrganizationSuspendedUseCase {
    return makeSetOrganizationSuspendedUseCase({
      tenants: this.getTenantRepository(),
      users: this.getUserRepository(),
      audit: this.getCreateAuditLogUseCase(),
    });
  }

  getDeleteOrganizationUseCase(): DeleteOrganizationUseCase {
    return makeDeleteOrganizationUseCase({ tenants: this.getTenantRepository(), users: this.getUserRepository() });
  }

  getSweepDeletedOrganizationsUseCase(): SweepDeletedOrganizationsUseCase {
    return makeSweepDeletedOrganizationsUseCase({
      tenants: this.getTenantRepository(),
      eraser: new FirebaseOrganizationEraser(getDb(), getBucket()),
      log: (message) => console.error(message),
    });
  }

  getDeleteUserAccountUseCase(): DeleteUserAccountUseCase {
    return makeDeleteUserAccountUseCase({
      users: this.getUserRepository(),
      tenants: this.getTenantRepository(),
      transfer: this.getTransferOrganizationOwnershipUseCase(),
      suspend: this.getSetOrganizationSuspendedUseCase(),
      accounts: new FirebaseAccountSignInSwitch(getAuth()),
      eraser: new FirebaseAccountEraser(getDb(), getAuth(), this.getAssistantUploadStore()),
    });
  }

  getSetUserDisabledUseCase(): SetUserDisabledUseCase {
    return makeSetUserDisabledUseCase({
      users: this.getUserRepository(),
      members: this.getTenantMemberRepository(),
      accounts: new FirebaseAccountSignInSwitch(getAuth()),
    });
  }

  getManageMemberMfaUseCase(): ManageMemberMfaUseCase {
    return makeManageMemberMfaUseCase({
      policies: this.getMemberMfaPolicyRepository(),
      factors: this.getMfaFactorRepository(),
      members: this.getTenantMemberRepository(),
      systemAccounts: (userIds) => this.getUserRepository().getSystemAccounts(userIds),
      tenantIdsOf: (userId) => this.getUserRepository().getTenantIds(userId),
      roleNames: async (tenantId, roleIds) => {
        const snaps = await getDb().getAll(...roleIds.map((roleId) => getDb().doc(`tenants/${tenantId}/roles/${roleId}`)));
        return snaps.map((snap) => (typeof snap.get('name') === 'string' ? (snap.get('name') as string) : snap.id));
      },
      materialize: (tenantId) => this.getMaterializeMemberPermissionsUseCase().execute({ tenantId }),
      now: () => new Date(),
      audit: this.getCreateAuditLogUseCase(),
    });
  }

  getScreenDefinitionCache(): ScreenDefinitionCache {
    if (!this.screenDefinitionCache) {
      this.screenDefinitionCache = new ScreenDefinitionCache(getDb());
    }
    return this.screenDefinitionCache;
  }

  getAggregateRecomputeDeps(): AggregateLiveDeps {
    if (!this.aggregateRecomputeDeps) {
      this.aggregateRecomputeDeps = {
        screenProvider: this.getScreenDefinitionCache(),
        queryRepository: new FirestoreWorkflowQueryRepository(getDb()),
        settlement: new FirebaseAggregateSettlementRepository(getDb()),
        now: () => Date.now(),
        logger: { warn: (message: string) => console.warn(`[aggregate] ${message}`) },
        timeZoneOf: (tenantId: string) => tenantTimeZone(tenantId),
        businessCalendarsOf: (tenantId: string) => this.getBusinessCalendarLoader().load(tenantId),
      };
    }
    return this.aggregateRecomputeDeps;
  }

  /** A declaração relida do banco: o recálculo não pode agir sobre a tela de antes do cache vencer. */
  getFreshSchemaContext(tenantId: string): Promise<SchemaContext> {
    const cache = this.getScreenDefinitionCache();
    cache.invalidate(tenantId);
    return cache.getSchemaContext(tenantId);
  }

  private workflowTaskRepository: FirestoreWorkflowTaskRepository | null = null;

  /** A caixa de tarefas das aprovações — a do passo, a da retomada e a da decisão são a mesma. */
  getWorkflowVersionRepository(): FirestoreWorkflowVersionRepository {
    return new FirestoreWorkflowVersionRepository(getDb(), 'workflow');
  }

  getScriptVersionRepository(): FirestoreWorkflowVersionRepository {
    return new FirestoreWorkflowVersionRepository(getDb(), 'script');
  }

  getWorkflowTaskRepository(): FirestoreWorkflowTaskRepository {
    if (!this.workflowTaskRepository) this.workflowTaskRepository = new FirestoreWorkflowTaskRepository(getDb());
    return this.workflowTaskRepository;
  }

  getWorkflowClockDeps(): WorkflowClockDeps {
    if (!this.workflowClockDeps) {
      const repository = new FirebaseWorkflowClockRepository(getDb());
      this.workflowClockDeps = {
        repository,
        officeTimeZone: (tenantId) => tenantTimeZone(tenantId),
        deactivatedPluginIds: (tenantId) => this.getInstalledExtensionCache().deactivatedPluginIds(tenantId),
        resolveDateField: async (tenantId, prefix, field) => {
          const ctx = await this.getScreenDefinitionCache().getSchemaContext(tenantId);
          const entity = eventEntity(dateReachedEventName(prefix), ctx);
          return entity && entityDateFieldKeys(entity).includes(field) ? { collection: entity.collection } : null;
        },
        now: () => new Date(),
        logger: console,
        organizationSuspended: (tenantId) => isOrganizationSuspended(tenantId),
        reportGivenUp: async (report) => {
          // O nome ajuda quem lê a auditoria; sem ele, o id da automação continua na entrada.
          const definition = await this.getWorkflowDefinitionRepository().findById(report.tenantId, report.definitionId).catch(() => null);
          const text = workflowClockGiveUpText(report);
          await this.getCreateAuditLogUseCase().execute({
            tenantId: report.tenantId,
            title: '@core.automation/workflow.clock.audit.given-up.title',
            titleParams: { workflow: definition?.name || report.definitionId },
            userId: 'system',
            userName: SYSTEM_ACTOR_NAME,
            photoURL: '',
            action: 'SYSTEM',
            severity: 'CRITICAL',
            type: 'ERROR',
            entity: 'Workflow',
            entityId: report.definitionId,
            text: text.message,
            textParams: text.messageParams,
          });
        },
        resume: async (entry) => {
          await this.ensureWorkflowStepsRegistered();
          return resumeWorkflowExecution(entry, {
            executionRepository: this.getWorkflowExecutionRepository(),
            clockRepository: repository,
            definitionRepository: this.getWorkflowDefinitionRepository(),
            registry: stepRegistry,
            services: this.getWorkflowServices(),
            hydrator: this.getWorkflowContextHydrator(),
            deactivatedPluginIds: (tenantId) => this.getInstalledExtensionCache().deactivatedPluginIds(tenantId),
            expireTask: (tenantId, taskId, at) => this.getWorkflowTaskRepository().expire(tenantId, taskId, at),
            findVersion: (tenantId, definitionId, version) =>
              this.getWorkflowVersionRepository().findVersion(tenantId, definitionId, version),
            dependencyChangedAt: async (tenantId, kind, ref) => (kind === 'script'
              ? (await new FirebaseScriptRepository(getDb()).findByRef(tenantId, ref))?.updatedAt
              : (await this.getWorkflowDefinitionRepository().findByRef(tenantId, ref))?.updatedAt) ?? null,
            now: () => new Date(),
          });
        },
      };
    }
    return this.workflowClockDeps;
  }

  getRecordSearchDeps(): RecordSearchDeps {
    if (!this.recordSearchDeps) {
      this.recordSearchDeps = {
        repository: new FirebaseRecordSearchRepository(getDb()),
        schemaContext: (tenantId: string) => this.getScreenDefinitionCache().getSchemaContext(tenantId),
        freshSchemaContext: (tenantId: string) => this.getFreshSchemaContext(tenantId),
        // O rótulo de uma lista declarada por extensão é referência de mensagem: o termo é a palavra
        // que o escritório LÊ, no idioma dele, e não a chave do catálogo.
        catalog: (tenantId: string) => this.officeMessageCatalog(tenantId),
        now: () => Date.now(),
        logger: { warn: (message: string) => console.warn(`[record-search] ${message}`) },
      };
    }
    return this.recordSearchDeps;
  }

  getVisibilityRootDeps(): VisibilityRootDeps {
    if (!this.visibilityRootDeps) {
      this.visibilityRootDeps = {
        repository: new FirebaseVisibilityRootRepository(getDb()),
        schemaContext: (tenantId: string) => this.getScreenDefinitionCache().getSchemaContext(tenantId),
        freshSchemaContext: (tenantId: string) => this.getFreshSchemaContext(tenantId),
        now: () => Date.now(),
        logger: { warn: (message: string) => console.warn(`[visibility-root] ${message}`) },
      };
    }
    return this.visibilityRootDeps;
  }

  getRecordCreatedAtDeps(): RecordCreatedAtDeps {
    if (!this.recordCreatedAtDeps) {
      this.recordCreatedAtDeps = {
        repository: new FirebaseRecordCreatedAtRepository(getDb()),
        schemaContext: (tenantId: string) => this.getScreenDefinitionCache().getSchemaContext(tenantId),
      };
    }
    return this.recordCreatedAtDeps;
  }

  /** O catálogo do ESCRITÓRIO: o idioma que ele escolheu, com as traduções das extensões instaladas. */
  private async officeMessageCatalog(tenantId: string): Promise<MessageCatalog> {
    const [bundles, office] = await Promise.all([
      this.getInstalledExtensionCache().messageBundles(tenantId),
      getDb().collection('tenants').doc(tenantId).collection('settings').doc('tenant').get(),
    ]);
    return agentCatalog(bundles, configuredLocale({}, settingsValuesOf(office.data())) ?? DEFAULT_LOCALE);
  }

  getScreenSeedDeps(): ScreenSeedDeps {
    if (!this.screenSeedDeps) {
      this.screenSeedDeps = {
        repository: new FirebaseScreenSeedRepository(getDb()),
        writeSeed: makeScreenSeedWriter({
          mutationRepository: new FirestoreWorkflowMutationRepository(getDb()),
          screenProvider: this.getScreenDefinitionCache(),
        }),
        prepare: async (tenantId) => {
          await this.getFreshSchemaContext(tenantId);
        },
        // O catálogo do escritório vem do cache das extensões, que pode ainda não ter a que acabou de
        // ser instalada. O do PACOTE fica por baixo: é ele que garante a tradução que a própria extensão
        // traz, e o escritório (um pacote de idioma por cima) continua mandando no que já tem.
        resolverFor: async (tenantId, pkg) => {
          const office = await this.officeMessageCatalog(tenantId);
          const manifest = (pkg as { manifest?: { contributes?: Contribution[] } } | null)?.manifest;
          const catalog = catalogWithFallback(office, packageMessageCatalog(manifest?.contributes, office.locale));
          return (ref) => translate(catalog, ref);
        },
        recordPass: async (tenantId, summary) => {
          try {
            await this.getCreateAuditLogUseCase().execute({
              tenantId,
              title: '@core.admin/audit.extension-seed.title',
              titleParams: { extension: summary.pluginId },
              userId: 'system',
              userName: SYSTEM_ACTOR_NAME,
              photoURL: '',
              action: 'SYSTEM',
              severity: summary.failed > 0 ? 'HIGH' : 'LOW',
              type: 'AUDIT',
              entity: EXTENSION_SEEDS_COLLECTION,
              entityId: summary.pluginId,
              text: '@core.admin/audit.extension-seed.text',
              textParams: {
                extension: summary.pluginId,
                screens: String(summary.screens),
                created: String(summary.created),
                matched: String(summary.matched),
                failed: String(summary.failed),
              },
            });
          } catch (error) {
            console.error(`[extension-seed] Falha ao registrar a auditoria de ${tenantId}/${summary.pluginId}:`, error);
          }
        },
        now: () => Date.now(),
        logger: { warn: (message: string) => console.warn(`[extension-seed] ${message}`) },
      };
    }
    return this.screenSeedDeps;
  }

  getAggregateBackfillDeps(): AggregateBackfillDeps {
    if (!this.aggregateBackfillDeps) {
      this.aggregateBackfillDeps = {
        ...this.getAggregateRecomputeDeps(),
        backfillRepository: new FirebaseAggregateBackfillRepository(getDb()),
        freshSchemaContext: (tenantId: string) => this.getFreshSchemaContext(tenantId),
        now: () => Date.now(),
        recordPassFinished: async (tenantId, table, state) => {
          // A passada que não mudou nenhum registro não tem o que registrar — é o caso comum da
          // primeira conferência depois de uma atualização, sobre telas que já estavam certas.
          if (state.written === 0 && state.failed === 0 && state.truncated === 0) return;
          try {
            await this.getCreateAuditLogUseCase().execute({
              tenantId,
              title: '@core.admin/audit.aggregate-backfill.title',
              userId: 'system',
              userName: AGGREGATE_ENGINE_ACTOR,
              photoURL: '',
              action: 'SYSTEM',
              severity: state.failed > 0 ? 'HIGH' : 'LOW',
              type: 'AUDIT',
              entity: table,
              entityId: table,
              text: '@core.admin/audit.aggregate-backfill.text',
              textParams: {
                screen: table,
                processed: String(state.processed),
                written: String(state.written),
                failed: String(state.failed),
                truncated: String(state.truncated),
              },
            });
          } catch (error) {
            console.error(`[aggregate-backfill] Falha ao registrar a auditoria de ${tenantId}/${table}:`, error);
          }
        },
      };
    }
    return this.aggregateBackfillDeps;
  }

  getRollupLedgerDeps(): RollupLedgerDeps {
    if (!this.rollupLedgerDeps) {
      this.rollupLedgerDeps = {
        screenProvider: this.getScreenDefinitionCache(),
        rollupRepository: new FirebaseRollupRepository(getDb()),
      };
    }
    return this.rollupLedgerDeps;
  }

  getRollupBackfillDeps(): RollupBackfillDeps {
    if (!this.rollupBackfillDeps) {
      this.rollupBackfillDeps = {
        jobRepository: new FirebaseAggregateBackfillRepository(getDb(), ROLLUP_BACKFILL_COLLECTION),
        rollupRepository: this.getRollupLedgerDeps().rollupRepository,
        freshSchemaContext: (tenantId: string) => this.getFreshSchemaContext(tenantId),
        now: () => Date.now(),
        logger: { warn: (message: string) => console.warn(`[rollup-backfill] ${message}`) },
      };
    }
    return this.rollupBackfillDeps;
  }

  getRecordKeyAdoptionDeps(): RecordKeyAdoptionDeps {
    if (!this.recordKeyAdoptionDeps) {
      this.recordKeyAdoptionDeps = {
        adoptionRepository: new FirebaseRecordKeyAdoptionRepository(getDb()),
        freshSchemaContext: (tenantId: string) => this.getFreshSchemaContext(tenantId),
        now: () => Date.now(),
        logger: { warn: (message: string) => console.warn(`[record-key-adoption] ${message}`) },
        recordPassFinished: async (tenantId, collection, state) => {
          const adopting = Object.keys(state.pending);
          // A passada que só confirmou o que já estava reservado não tem o que registrar — é o caso
          // da primeira conferência depois de uma atualização, sobre chaves que já valiam.
          if (adopting.length === 0 && state.reserved === 0) return;
          const keys = (adopting.length > 0 ? adopting : Object.keys(state.adopted)).join(', ');
          try {
            await this.getCreateAuditLogUseCase().execute({
              tenantId,
              title: '@core.admin/audit.record-key-adoption.title',
              userId: 'system',
              userName: SYSTEM_ACTOR_NAME,
              photoURL: '',
              action: 'SYSTEM',
              severity: adopting.length > 0 ? 'HIGH' : 'LOW',
              type: 'AUDIT',
              entity: collection,
              entityId: collection,
              text: adopting.length > 0
                ? '@core.admin/audit.record-key-adoption.pending.text'
                : '@core.admin/audit.record-key-adoption.active.text',
              textParams: {
                screen: collection,
                keys,
                processed: String(state.processed),
                reserved: String(state.reserved),
                issues: String(state.issueCount),
                failed: String(state.failed),
              },
            });
          } catch (error) {
            console.error(`[record-key-adoption] Falha ao registrar a auditoria de ${tenantId}/${collection}:`, error);
          }
          // Falhar ao avisar nunca desfaz nem trava a adoção: o aviso da listagem continua lá.
          try {
            await notifyRecordKeyConflicts({
              schemaContext: (id) => this.getScreenDefinitionCache().getSchemaContext(id),
              dispatch: this.getDispatchNotificationUseCase(),
            }, tenantId, collection, state);
          } catch (error) {
            console.error(`[record-key-adoption] Falha ao avisar os conflitos de ${tenantId}/${collection}:`, error);
          }
        },
      };
    }
    return this.recordKeyAdoptionDeps;
  }

  // ── Conversas com quem é de fora (#178) ──────────────────────────────────────

  getConversationTransport(): IConversationTransport {
    this.conversationTransport ??= new WhatsAppCloudTransport();
    return this.conversationTransport;
  }

  getConversationChannelRepository(): IConversationChannelRepository {
    this.conversationChannelRepo ??= new FirestoreConversationChannelRepository(getDb());
    return this.conversationChannelRepo;
  }

  private getConversationMediaStore(): IConversationMediaStore {
    this.conversationMediaStore ??= new StorageConversationMediaStore(getBucket);
    return this.conversationMediaStore;
  }

  getConversationRepository(): IConversationRepository {
    this.conversationRepo ??= new FirestoreConversationRepository(getDb(), this.getConversationMediaStore());
    return this.conversationRepo;
  }

  private readonly conversationPolicy = async (tenantId: string) =>
    conversationPolicyOf(await this.getTenantSettingsRepository().getTenantValues(tenantId));

  isConversationInboxOn(tenantId: string): Promise<boolean> {
    return this.getInstalledExtensionCache().claimsFunction(tenantId, CONVERSATION_PROCESS_FUNCTION);
  }

  async conversationMemberName(tenantId: string, userId: string): Promise<string> {
    const member = await this.getTenantMemberRepository().getMember(tenantId, userId);
    return member?.displayName || (await this.getUserRepository().getUserInfo(userId)).displayName || '';
  }

  /** Quem pode receber uma conversa: o mesmo conjunto que é avisado da fila. */
  async conversationAgents(tenantId: string): Promise<ConversationAgent[]> {
    const ids = await new FirestoreNotificationDirectory(getDb()).memberIdsGranting(tenantId, PERMISSION_CONVERSATIONS_REPLY, 200);
    const agents = await Promise.all(ids.map(async (id) => ({ id, name: await this.conversationMemberName(tenantId, id) })));
    return agents.sort((left, right) => left.name.localeCompare(right.name));
  }

  getReceiveConversationEventsUseCase(): ReceiveConversationEventsUseCase {
    return makeReceiveConversationEventsUseCase({
      channels: this.getConversationChannelRepository(),
      conversations: this.getConversationRepository(),
      transport: this.getConversationTransport(),
      isActive: async (tenantId) => !(await isOrganizationSuspended(tenantId))
        && await this.getInstalledExtensionCache().claimsFunction(tenantId, CONVERSATION_WEBHOOK_FUNCTION),
      onDiscard: (discard) => console.info('[conversations] Entrega aceita e descartada:', discard),
      now: Date.now,
    });
  }

  getProcessConversationEventUseCase(): ProcessConversationEventUseCase {
    return makeProcessConversationEventUseCase({
      channels: this.getConversationChannelRepository(),
      conversations: this.getConversationRepository(),
      transport: this.getConversationTransport(),
      media: this.getConversationMediaStore(),
      identity: this.getConversationIdentityUseCase(),
      policy: this.conversationPolicy,
      texts: conversationTexts(
        makeNotificationTextCatalog(this.getInstalledExtensionCache()),
        (tenantId) => new FirestoreNotificationDirectory(getDb()).officeLocale(tenantId),
      ),
      notifyTeam: conversationTeamNotifier(this.getDispatchNotificationUseCase()),
      warn: (message, detail) => console.warn(message, detail),
      now: Date.now,
    });
  }

  getConversationDeskUseCase(): ConversationDeskUseCase {
    return makeConversationDeskUseCase({
      channels: this.getConversationChannelRepository(),
      conversations: this.getConversationRepository(),
      transport: this.getConversationTransport(),
      // Quem, o quê e com quem — nunca o texto: a Auditoria é lida por quem não lê as conversas.
      audit: (tenantId, actor, action, thread, detail) => this.getCreateAuditLogUseCase().execute({
        tenantId,
        title: `@core.conversations/audit.${action}`,
        userId: actor.id,
        userName: actor.name,
        photoURL: '',
        action: action === 'erased' ? 'DELETE' : 'UPDATE',
        severity: action === 'erased' ? 'HIGH' : 'LOW',
        entity: 'ConversationThread',
        entityId: thread.id,
        text: `@core.conversations/audit.${action}.text`,
        // O apagado a pedido da pessoa não pode sobreviver no registro de que foi apagado.
        textParams: { contact: action === 'erased' ? '' : thread.contactName, member: detail?.member ?? '' },
      }),
      warn: (message, detail) => console.warn(message, detail),
      now: Date.now,
    });
  }

  getConversationIdentityUseCase(): ConversationIdentityUseCase {
    const catalog = makeNotificationTextCatalog(this.getInstalledExtensionCache());
    const officeLocale = (tenantId: string) => new FirestoreNotificationDirectory(getDb()).officeLocale(tenantId);
    return makeConversationIdentityUseCase({
      channels: this.getConversationChannelRepository(),
      conversations: this.getConversationRepository(),
      transport: this.getConversationTransport(),
      portal: this.getPortalRepository(),
      recognize: makeRecognizeConversationGuestUseCase({
        portal: this.getPortalRepository(),
        screens: async (tenantId) => [...(await this.getScreenDefinitionCache().getSchemaContext(tenantId)).screens.values()],
        search: new FirebaseRecordSearchRepository(getDb()),
      }).execute,
      records: makeFindConversationRecordsUseCase({
        portal: this.getPortalRepository(),
        schemaContext: (tenantId) => this.getScreenDefinitionCache().getSchemaContext(tenantId),
        search: new FirebaseRecordSearchRepository(getDb()),
      }).execute,
      invite: async (tenantId, record, actor) => {
        const [tenant, locale] = await Promise.all([this.getTenantRepository().getById(tenantId), officeLocale(tenantId)]);
        await this.getInvitePortalUserUseCase().execute({
          tenantId, tenantName: tenant?.name ?? '', email: record.email, subjectKey: portalSubjectKey(record.collection, record.recordId),
          actor: { userId: actor.id, userName: actor.name }, origin: 'conversation', displayName: record.title,
          ...(locale ? { locale } : {}),
        });
      },
      policy: this.conversationPolicy,
      // Quem lê é o contato, que não tem idioma aqui: vale o do escritório.
      text: async (tenantId, key, params = {}) => (
        (await catalog.resolverFor(tenantId, await officeLocale(tenantId)))(`@core.conversations/auto.identity.${key}`, params)
      ),
      acceptsEmailProof: async (tenantId) => (await this.getPortalSignInOptionsUseCase().execute(tenantId)).emailLink,
      canSendEmail: async (tenantId) => (await this.getNotificationEmailConfigRepository().get(tenantId)) !== null,
      sendCode: conversationCodeMailer({
        credentials: this.getNotificationEmailConfigRepository(),
        transport: new SmtpEmailTransport(),
        appearance: new FirestoreNotificationAppearance(getDb()),
        catalog,
        officeLocale,
        tenantName: async (tenantId) => (await this.getTenantRepository().getById(tenantId))?.name ?? '',
      }),
      // Nunca o código, nem o que foi digitado no lugar dele.
      audit: (tenantId, { change, method, actor, contactId, contact, guest }) => this.getCreateAuditLogUseCase().execute({
        tenantId,
        title: `@core.conversations/audit.identity.${change}`,
        userId: actor.id,
        userName: actor.name,
        photoURL: '',
        action: change === 'linked' ? 'CREATE' : change === 'removed' ? 'DELETE' : 'SYSTEM',
        severity: change === 'refused' ? 'HIGH' : 'LOW',
        entity: 'ConversationContact',
        entityId: contactId,
        text: `@core.conversations/audit.identity.${change}.${method}`,
        textParams: { contact, guest },
      }),
      warn: (message, detail) => console.warn(message, detail),
      now: Date.now,
    });
  }

  getManageConversationChannelsUseCase(): ManageConversationChannelsUseCase {
    const project = process.env.GCLOUD_PROJECT ?? '';
    return makeManageConversationChannelsUseCase({
      channels: this.getConversationChannelRepository(),
      transport: this.getConversationTransport(),
      webhookUrl: (tenantId, channelId) => (project
        ? `https://southamerica-east1-${project}.cloudfunctions.net/${CONVERSATION_WEBHOOK_FUNCTION}/${tenantId}/${channelId}`
        : null),
      audit: async (tenantId, actorId, action, channel) => this.getCreateAuditLogUseCase().execute({
        tenantId,
        title: `@core.conversations/audit.channel.${action}`,
        userId: actorId,
        userName: await this.conversationMemberName(tenantId, actorId),
        photoURL: '',
        action: action === 'removed' ? 'DELETE' : 'UPDATE',
        severity: 'HIGH',
        entity: 'ConversationChannel',
        entityId: channel.id,
        text: `@core.conversations/audit.channel.${action}.text`,
        textParams: { name: channel.name },
      }),
      warn: (message, detail) => console.warn(message, detail),
      now: Date.now,
    });
  }

  getSweepConversationsUseCase(): SweepConversationsUseCase {
    return makeSweepConversationsUseCase({
      channels: this.getConversationChannelRepository(),
      conversations: this.getConversationRepository(),
      policy: this.conversationPolicy,
      isGone: isOrganizationGone,
      warn: (message, detail) => console.warn(message, detail),
      now: Date.now,
    });
  }

  getNotificationEmailConfigRepository(): INotificationEmailConfigRepository {
    if (!this.notificationEmailConfigRepo) {
      this.notificationEmailConfigRepo = new FirestoreNotificationEmailConfigRepository(getDb());
    }
    return this.notificationEmailConfigRepo;
  }

  getNotificationSmsConfigRepository(): INotificationSmsConfigRepository {
    if (!this.notificationSmsConfigRepo) this.notificationSmsConfigRepo = new FirestoreNotificationSmsConfigRepository(getDb());
    return this.notificationSmsConfigRepo;
  }

  getSmsTransport(): ISmsTransport {
    if (!this.smsTransport) this.smsTransport = new HttpSmsTransport();
    return this.smsTransport;
  }

  getNotificationContactLog(): INotificationContactLog {
    if (!this.notificationContactLog) {
      this.notificationContactLog = new FirestoreNotificationContactLog(getDb(), new ContactTicketKeyStore(getDb()));
    }
    return this.notificationContactLog;
  }

  getNotificationOptOutUseCase(): NotificationOptOutUseCase {
    return makeNotificationOptOutUseCase({
      contacts: this.getNotificationContactLog(),
      audit: this.getCreateAuditLogUseCase(),
      tenantName: async (tenantId) => (await this.getTenantRepository().getById(tenantId))?.name ?? '',
      now: () => new Date(),
    });
  }

  getVapidKeyStore(): VapidKeyStore {
    if (!this.vapidKeyStore) this.vapidKeyStore = new VapidKeyStore(getDb());
    return this.vapidKeyStore;
  }

  getDispatchNotificationUseCase(): DispatchNotificationUseCase {
    if (!this.dispatchNotificationUC) {
      this.dispatchNotificationUC = makeDispatchNotificationUseCase({
        createAuditLog: this.getCreateAuditLogUseCase(),
        directory: new FirestoreNotificationDirectory(getDb()),
        inbox: new FirestoreNotificationInboxRepository(getDb()),
        emailConfig: this.getNotificationEmailConfigRepository(),
        emailTransport: new SmtpEmailTransport(),
        push: new StandardWebPushSender(getDb(), this.getVapidKeyStore(), webPushSubject),
        catalog: makeNotificationTextCatalog(this.getInstalledExtensionCache()),
        dispatches: new FirestoreNotificationDispatchLog(getDb()),
        appearance: new FirestoreNotificationAppearance(getDb()),
        portalGuests: makeResolvePortalGuestsUseCase(this.getPortalRepository()),
        contacts: this.getNotificationContactLog(),
        smsConfig: this.getNotificationSmsConfigRepository(),
        smsTransport: this.getSmsTransport(),
        tenantName: async (tenantId) => (await this.getTenantRepository().getById(tenantId))?.name ?? '',
        now: () => new Date(),
        organizationSuspended: (tenantId) => isOrganizationSuspended(tenantId),
      });
    }
    return this.dispatchNotificationUC;
  }

  getRecordDocumentWriter(): IRecordDocumentWriter {
    if (!this.recordDocumentWriter) this.recordDocumentWriter = new FirebaseRecordDocumentWriter();
    return this.recordDocumentWriter;
  }

  getRecordDocumentHasher(): IRecordDocumentHasher {
    if (!this.recordDocumentHasher) this.recordDocumentHasher = new FirebaseRecordDocumentHasher();
    return this.recordDocumentHasher;
  }

  getDownloadWriter(): IDownloadWriter {
    if (!this.downloadWriter) this.downloadWriter = new FirebaseDownloadWriter();
    return this.downloadWriter;
  }

  getAttachDownloadToRecordUseCase(): AttachDownloadToRecordUseCase {
    if (!this.attachDownloadUC) {
      this.attachDownloadUC = makeAttachDownloadToRecordUseCase({
        downloads: new FirebaseDownloadStore(),
        screens: this.getScreenDefinitionCache(),
        records: new WorkflowDocumentRecordReader(
          new FirestoreWorkflowRecordFetcher(getDb()),
          this.getScreenDefinitionCache(),
          new FirestoreWorkflowQueryRepository(getDb()),
        ),
        writer: this.getRecordDocumentWriter(),
        timeZoneOf: (tenantId) => tenantTimeZone(tenantId),
      });
    }
    return this.attachDownloadUC;
  }

  getRecordDocumentSharing(): IRecordDocumentSharing {
    if (!this.recordDocumentSharing) {
      this.recordDocumentSharing = new FirebaseRecordDocumentSharing(
        getDb(),
        (tenantId) => this.getPortalRepository().getScreens(tenantId),
      );
    }
    return this.recordDocumentSharing;
  }

  getShareRecordDocumentsUseCase(): ShareRecordDocumentsUseCase {
    return makeShareRecordDocumentsUseCase({
      screens: this.getScreenDefinitionCache(),
      sharing: this.getRecordDocumentSharing(),
    });
  }

  getRenderDocumentUseCase(): RenderDocumentUseCase {
    if (!this.renderDocumentUC) {
      this.renderDocumentUC = makeRenderDocumentUseCase({
        templates: new FirestoreDocumentTemplateSource(
          getDb(),
          this.getInstalledExtensionCache(),
          this.getScreenDefinitionCache(),
        ),
        screens: this.getScreenDefinitionCache(),
        records: new WorkflowDocumentRecordReader(
          new FirestoreWorkflowRecordFetcher(getDb()),
          this.getScreenDefinitionCache(),
          new FirestoreWorkflowQueryRepository(getDb()),
          (tenantId) => this.getInstalledExtensionCache().declaredIndexes(tenantId),
        ),
        renderer: new TemplateDocumentRenderer(),
        writer: this.getRecordDocumentWriter(),
        downloads: this.getDownloadWriter(),
        downloadPolicyOf: async (tenantId) =>
          downloadPolicyOf(await this.getTenantSettingsRepository().getTenantValues(tenantId)),
        // O documento é do ESCRITÓRIO: o idioma é o dele, não o de quem apertou o botão.
        localeOf: async (tenantId) => preferredLocale({}, await this.getTenantSettingsRepository().getTenantValues(tenantId)),
        timeZoneOf: (tenantId) => tenantTimeZone(tenantId),
        businessCalendarsOf: (tenantId) => this.getBusinessCalendarLoader().load(tenantId),
        portalShowsDocuments: (tenantId, collection) => this.getRecordDocumentSharing().portalShowsDocuments(tenantId, collection),
      });
    }
    return this.renderDocumentUC;
  }

  getWorkflowContextHydrator(): WorkflowContextHydrator {
    if (!this.workflowContextHydrator) {
      this.workflowContextHydrator = new WorkflowContextHydrator(
        new FirestoreWorkflowRecordFetcher(getDb()),
        this.getScreenDefinitionCache(),
      );
    }
    return this.workflowContextHydrator;
  }

  getRunWorkflowsForEventUseCase(): RunWorkflowsForEventUseCase {
    if (!this.runWorkflowsForEventUC) {
      this.runWorkflowsForEventUC = makeRunWorkflowsForEventUseCase(
        this.getWorkflowDefinitionRepository(),
        this.getWorkflowExecutionRepository(),
        stepRegistry,
        this.getWorkflowServices(),
        this.getWorkflowContextHydrator(),
        {
          deactivatedPluginIds: (tenantId) => this.getInstalledExtensionCache().deactivatedPluginIds(tenantId),
          onDateReachedSave: (event, definitions) => dateReachedOnSave(event, definitions, this.getWorkflowClockDeps()),
          clockRepository: this.getWorkflowClockDeps().repository,
        },
      );
    }
    return this.runWorkflowsForEventUC;
  }

  getRunCalledWorkflowUseCase(): RunCalledWorkflowUseCase {
    if (!this.runCalledWorkflowUC) {
      this.runCalledWorkflowUC = makeRunCalledWorkflowUseCase(
        this.getWorkflowDefinitionRepository(),
        this.getWorkflowExecutionRepository(),
        stepRegistry,
        this.getWorkflowServices(),
        this.getWorkflowContextHydrator(),
      );
    }
    return this.runCalledWorkflowUC;
  }

  /**
   * Composition root do Workflow Engine: registra os Steps concretos no StepRegistry.
   * Idempotente e chamado uma única vez por instância da function (guardado por
   * `workflowStepsRegistered`), tipicamente no cold start.
   * O catálogo é servido diretamente via getWorkflowStepCatalog cloud function.
   */
  async ensureWorkflowStepsRegistered(): Promise<void> {
    if (this.workflowStepsRegistered) return;
    registerStepsFromPlugins({
      createAuditLogUseCase: this.getCreateAuditLogUseCase(),
      dispatchNotificationUseCase: this.getDispatchNotificationUseCase(),
      renderDocumentUseCase: this.getRenderDocumentUseCase(),
      shareRecordDocumentsUseCase: this.getShareRecordDocumentsUseCase(),
      portalAccess: this.getPortalAccessStepServices(),
      workflowQueryRepository: new FirestoreWorkflowQueryRepository(getDb()),
      workflowRecordFetcher: new FirestoreWorkflowRecordFetcher(getDb()),
      workflowMutationRepository: new FirestoreWorkflowMutationRepository(getDb()),
      screenDefinitionProvider: this.getScreenDefinitionCache(),
      scriptRepository: new FirebaseScriptRepository(getDb()),
      runCalledWorkflowUseCase: this.getRunCalledWorkflowUseCase(),
      workflowDefinitionRepository: this.getWorkflowDefinitionRepository(),
      aiConnectionRepository: this.getAIConnectionRepository(),
      callAIUseCase: this.getCallAIUseCase(),
      http: { ...this.getHttpDeliveryDeps(), dispatches: this.getHttpDispatchRepository() },
      approval: {
        tasks: this.getWorkflowTaskRepository(),
        memberIdsGranting: (tenantId, permission, limit) =>
          new FirestoreNotificationDirectory(getDb()).memberIdsGranting(tenantId, permission, limit),
        dispatch: this.getDispatchNotificationUseCase(),
        screens: this.getScreenDefinitionCache(),
        portalGuests: makeResolvePortalGuestsUseCase(this.getPortalRepository()),
      },
      reportReader: new FirestoreReportDefinitionReader(getDb()),
      reportSnapshots: new FirestoreReportSnapshotRepository(getDb()),
      reportRollups: new FirebaseRollupRepository(getDb()),
      reportFile: {
        sources: this.getRecordSearchDeps().repository,
        catalog: (tenantId) => this.getRecordSearchDeps().catalog(tenantId),
        localeOf: async (tenantId) => preferredLocale({}, await this.getTenantSettingsRepository().getTenantValues(tenantId)),
        downloads: this.getDownloadWriter(),
        downloadPolicyOf: async (tenantId) =>
          downloadPolicyOf(await this.getTenantSettingsRepository().getTenantValues(tenantId)),
        renderPdf: reportTableToPdf,
      },
      mail: {
        search: {
          getMailbox: (tenantId, id) => this.getMailboxRepository().get(tenantId, id),
          password: (tenantId, id) => this.getMailboxRepository().password(tenantId, id),
          reader: this.getMailReader(),
          now: () => new Date(),
        },
        saveAttachment: makeSaveMailAttachmentUseCase({
          messages: this.getMailboxRepository(),
          raw: this.getMailRawStore(),
          attachments: parseMailAttachments,
          screens: this.getScreenDefinitionCache(),
          records: new WorkflowDocumentRecordReader(
            new FirestoreWorkflowRecordFetcher(getDb()),
            this.getScreenDefinitionCache(),
            new FirestoreWorkflowQueryRepository(getDb()),
          ),
          writer: this.getRecordDocumentWriter(),
          timeZoneOf: (tenantId) => tenantTimeZone(tenantId),
        }),
      },
      readDocument: makeReadRecordDocumentUseCase({
        screens: this.getScreenDefinitionCache(),
        documents: new FirebaseRecordDocumentStore(),
        pdf: this.getPdfTextExtractor(),
      }),
    });
    this.workflowStepsRegistered = true;
  }

  /** A saída HTTP e a fronteira do escritório — as mesmas para o passo, a fila e o teste do editor. */
  getHttpDeliveryDeps(): HttpDeliveryDeps {
    if (!this.httpDeliveryDeps) {
      this.httpDeliveryDeps = {
        client: new SafeHttpClient(),
        policyOf: async (tenantId) => ({
          allowedHosts: asStringList(await officeSetting(tenantId, HTTP_ALLOWED_HOSTS_PROPERTY)),
          allowedPorts: asStringList(await officeSetting(tenantId, HTTP_ALLOWED_PORTS_PROPERTY)),
        }),
        credentials: new FirestoreHttpCredentialRepository(getDb()),
      };
    }
    return this.httpDeliveryDeps;
  }

  getMailboxRepository(): IMailboxRepository {
    if (!this.mailboxRepository) this.mailboxRepository = new FirestoreMailboxRepository(getDb());
    return this.mailboxRepository;
  }

  getMailReader(): IMailReader {
    if (!this.mailReader) this.mailReader = new ImapMailReader();
    return this.mailReader;
  }

  getMailRawStore(): IMailRawStore {
    if (!this.mailRawStore) this.mailRawStore = new StorageMailRawStore();
    return this.mailRawStore;
  }

  getHttpDispatchRepository(): IHttpDispatchRepository {
    if (!this.httpDispatchRepository) this.httpDispatchRepository = new FirestoreHttpDispatchRepository(getDb());
    return this.httpDispatchRepository;
  }

  getDeliverHttpDispatchUseCase(): DeliverHttpDispatchUseCase {
    if (!this.deliverHttpDispatchUC) {
      this.deliverHttpDispatchUC = makeDeliverHttpDispatchUseCase({
        delivery: this.getHttpDeliveryDeps(),
        dispatches: this.getHttpDispatchRepository(),
        now: () => new Date(),
      });
    }
    return this.deliverHttpDispatchUC;
  }
}

/**
 * O contato que o padrão VAPID pede ao serviço de push. É o endereço do próprio projeto — o Firebase o
 * expõe a toda function —, e não um domínio nosso: a instalação é do escritório.
 */
const webPushSubject = (): string => {
  const projectId = process.env.GCLOUD_PROJECT ?? process.env.GCP_PROJECT ?? '';
  return projectId ? `https://${projectId}.web.app` : 'mailto:postmaster@localhost';
};

export const getDI = (): DIContainer => DIContainer.getInstance();

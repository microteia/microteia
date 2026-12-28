import { Timestamp } from 'firebase-admin/firestore';
import type { DocumentSnapshot } from 'firebase-admin/firestore';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import type { Change, FirestoreEvent } from 'firebase-functions/v2/firestore';
import { skillRevisionOf } from '../../data/repositories/FirestoreAgentSkillVersionStore';
import type { SkillSnapshot, StoredSkillKind } from '../../domain/services/agentSkillVersions';
import { versionSkillOnWrite } from '../../domain/services/agentSkillVersions';
import { getDI } from '../di/container';
import { isOrganizationGone } from '../organization/organizationSuspension';
import { RETRIED_EVENT_OPTIONS, runRetriedEvent } from './shared/retriedEvent';

type SkillEvent = FirestoreEvent<Change<DocumentSnapshot> | undefined, { tenantId: string; skillId: string }>;

const snapshotOf = (document: DocumentSnapshot | undefined, eventTime: string): SkillSnapshot | null => {
  const data = document?.data();
  if (!document || !data) return null;
  return { data, revision: skillRevisionOf(document.updateTime ?? Timestamp.fromDate(new Date(eventTime))) };
};

const versionOnWrite = (kind: StoredSkillKind) => async (event: SkillEvent): Promise<void> => {
  const { tenantId, skillId } = event.params;
  if (await isOrganizationGone(tenantId)) return;
  const authorName = async (userId: string): Promise<string> =>
    (await getDI().getUserProfileLookupService().resolveActor(userId)).name;
  await runRetriedEvent('skill-version', `${tenantId}/${skillId}`, event.time, () => versionSkillOnWrite(
    {
      kind,
      skillId,
      before: snapshotOf(event.data?.before, event.time),
      after: snapshotOf(event.data?.after, event.time),
      time: new Date(event.time),
    },
    getDI().getAgentSkillVersionStore().of(tenantId, kind, authorName),
  ));
};

/** As versões das skills da organização (#176). Ver `versionSkillOnWrite`. */
export const versionAgentSkill = onDocumentWritten(
  { document: 'tenants/{tenantId}/agentSkills/{skillId}', ...RETRIED_EVENT_OPTIONS },
  versionOnWrite('organization'),
);

/** As das pessoais: saem com a skill, e nem a auditoria as vê. */
export const versionPersonalAgentSkill = onDocumentWritten(
  { document: 'tenants/{tenantId}/personalAgentSkills/{skillId}', ...RETRIED_EVENT_OPTIONS },
  versionOnWrite('personal'),
);

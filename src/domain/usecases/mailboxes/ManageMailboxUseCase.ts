import type { IMailboxService, SaveMailboxInput } from '../../repositories/IMailboxService';
import type { MailboxDiagnosis, MailboxDiagnosisRequest, MailboxListing, MailboxReceivedPage } from '../../schema/mailbox';
import { isPolledMailbox, mailboxSettingsIssue } from '../../schema/mailbox';
import { LocalizedError } from '../../errors/LocalizedError';

export type ManageMailboxUseCase = {
  list: (tenantId: string) => Promise<MailboxListing>;
  save: (tenantId: string, input: SaveMailboxInput) => Promise<string>;
  remove: (tenantId: string, id: string) => Promise<void>;
  test: (tenantId: string, id: string) => Promise<void>;
  diagnose: (tenantId: string, id: string, request: MailboxDiagnosisRequest) => Promise<MailboxDiagnosis>;
  received: (tenantId: string, id: string, cursor: string | null) => Promise<MailboxReceivedPage>;
};

export const makeManageMailboxUseCase = (service: IMailboxService): ManageMailboxUseCase => ({
  list: (tenantId) => service.list(tenantId),
  save: async (tenantId, input) => {
    const issue = mailboxSettingsIssue(input.settings);
    if (issue) throw new LocalizedError(issue);
    if (!input.id && isPolledMailbox(input.settings.source) && !input.password) {
      throw new LocalizedError('@core.automation/mailbox.issue.password');
    }
    return service.save(tenantId, input);
  },
  remove: (tenantId, id) => service.remove(tenantId, id),
  test: (tenantId, id) => service.test(tenantId, id),
  diagnose: (tenantId, id, request) => service.diagnose(tenantId, id, request),
  received: (tenantId, id, cursor) => service.received(tenantId, id, cursor),
});

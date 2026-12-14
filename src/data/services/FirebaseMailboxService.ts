import { httpsCallable } from 'firebase/functions';
import { functions } from '../../infrastructure/firebase/config';
import type { IMailboxService, SaveMailboxInput } from '../../domain/repositories/IMailboxService';
import type { MailboxDiagnosis, MailboxDiagnosisRequest, MailboxListing, MailboxReceivedPage, MailboxSettings } from '../../domain/schema/mailbox';

interface ManageMailboxPayload {
  tenantId: string;
  op: 'list' | 'save' | 'remove' | 'test' | 'diagnose' | 'received';
  id?: string;
  scope?: 'own' | 'office';
  settings?: MailboxSettings;
  password?: string;
  search?: MailboxDiagnosisRequest;
  cursor?: string;
}

type ManageMailboxResult = MailboxListing | MailboxDiagnosis | MailboxReceivedPage | { id: string } | { ok: true };

const manage = httpsCallable<ManageMailboxPayload, ManageMailboxResult>(functions, 'manageMailbox');

export class FirebaseMailboxService implements IMailboxService {
  async list(tenantId: string): Promise<MailboxListing> {
    return (await manage({ tenantId, op: 'list' })).data as MailboxListing;
  }

  async save(tenantId: string, input: SaveMailboxInput): Promise<string> {
    const result = await manage({
      tenantId,
      op: 'save',
      ...(input.id ? { id: input.id } : { scope: input.scope }),
      settings: input.settings,
      ...(input.password ? { password: input.password } : {}),
    });
    return (result.data as { id: string }).id;
  }

  async remove(tenantId: string, id: string): Promise<void> {
    await manage({ tenantId, op: 'remove', id });
  }

  async test(tenantId: string, id: string): Promise<void> {
    await manage({ tenantId, op: 'test', id });
  }

  async diagnose(tenantId: string, id: string, request: MailboxDiagnosisRequest): Promise<MailboxDiagnosis> {
    return (await manage({ tenantId, op: 'diagnose', id, search: request })).data as MailboxDiagnosis;
  }

  async received(tenantId: string, id: string, cursor: string | null): Promise<MailboxReceivedPage> {
    return (await manage({ tenantId, op: 'received', id, ...(cursor ? { cursor } : {}) })).data as MailboxReceivedPage;
  }
}

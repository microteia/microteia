import { describe, expect, it, vi } from 'vitest';
import {
  makeGetPortalContextUseCase,
  makeGetPortalDocumentUrlUseCase,
  makeInvitePortalUserUseCase,
  makeRevokePortalUserUseCase,
  makeSubmitPortalRecordUseCase,
  makeAttachPortalDocumentUseCase,
  makeUpdatePortalRecordUseCase,
} from './PortalAccessUseCases';
import type { PortalAccessAuditEntry, PortalAccessDeps } from './PortalAccessUseCases';
import { makeProjectPortalRecordUseCase } from './PortalProjectionUseCases';
import { CITY_SCREENS, EXTENSION_CITY_SCREENS, PUBLIC_CITY_SCREENS, makeFakePortalRepository } from '../repositories/fakePortalRepository';
import type { IPortalAccountService, PortalScreen } from '../repositories/IPortalRepository';
import { makeFakePortalIdentity } from '../repositories/fakePortalIdentity';
import { makeFakeRecordDocumentLinks } from '../repositories/fakeRecordDocumentLinks';

const TENANT = 'salvador';

const accountsWith = (existing: Record<string, string> = {}) => {
  const order: string[] = [];
  const accounts: IPortalAccountService = {
    findUserIdByEmail: vi.fn(async (email: string) =>
      (existing[email] ? { userId: existing[email], displayName: null } : null)),
    createAccount: vi.fn(async (email: string) => {
      order.push(`create:${email}`);
      return `uid-${email}`;
    }),
  };
  return { accounts, order };
};

const FISCAL = { userId: 'fiscal', userName: 'Fiscal' };

const accessDeps = (
  fake: ReturnType<typeof makeFakePortalRepository>,
  accounts: IPortalAccountService,
  options: { quota?: number } = {},
) => {
  const audited: PortalAccessAuditEntry[] = [];
  let used = 0;
  const identity = makeFakePortalIdentity(fake.users);
  const deps: PortalAccessDeps = {
    repo: fake.repo,
    identity: identity.identity,
    signIn: identity.config,
    accounts,
    audit: async (entry) => { audited.push(entry); },
    quota: {
      consume: async (_tenantId, limit) => {
        if (used >= Math.min(limit, options.quota ?? limit)) return false;
        used += 1;
        return true;
      },
    },
    now: () => new Date('2026-10-26T14:00:00Z'),
  };
  return { deps, audited, quotaUsed: () => used, identity };
};

const withInvites = (screens: PortalScreen[]): PortalScreen[] => screens.map((screen) =>
  (screen.id === 'companies' && screen.portal ? { ...screen, portal: { ...screen.portal, invites: { automation: true } } } : screen));

describe('convite do portal', () => {
  it('grava a marca ANTES de criar a conta — é o que impede o bootstrap de abrir um escritório', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.records.set('companies/acme', { name: 'Acme' });
    const { accounts, order } = accountsWith();
    const markInvite = fake.repo.markInvite;
    fake.repo.markInvite = async (email, tenantId) => {
      order.push(`mark:${email}`);
      await markInvite(email, tenantId);
    };

    const result = await makeInvitePortalUserUseCase(accessDeps(fake, accounts).deps).execute({
      tenantId: TENANT, tenantName: 'Salvador', email: ' Ana@Acme.com ', subjectKey: 'companies/acme', actor: FISCAL,
    });

    expect(order).toEqual(['mark:ana@acme.com', 'create:ana@acme.com']);
    expect(result).toEqual({ userId: 'uid-ana@acme.com', created: true, granted: true });
    expect(fake.users.get('uid-ana@acme.com')?.subjectKeys).toEqual(['companies/acme']);
  });

  it('o convite guarda o idioma de quem convidou — o do portal enquanto ninguém escolher outro', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.records.set('companies/acme', { name: 'Acme' });
    const grant = vi.spyOn(fake.repo, 'grantSubject');
    const { accounts } = accountsWith({ 'ana@acme.com': 'ana' });

    await makeInvitePortalUserUseCase(accessDeps(fake, accounts).deps).execute({
      tenantId: TENANT, tenantName: 'Salvador', email: 'ana@acme.com', subjectKey: 'companies/acme', actor: FISCAL, locale: 'pt-BR',
    });

    expect(grant).toHaveBeenCalledWith(TENANT, expect.objectContaining({ locale: 'pt-BR', invitedBy: 'fiscal' }), 'companies/acme');
  });

  it('quem já tem conta é só vinculado', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.records.set('companies/acme', { name: 'Acme' });
    const { accounts } = accountsWith({ 'ana@acme.com': 'ana' });

    const result = await makeInvitePortalUserUseCase(accessDeps(fake, accounts).deps).execute({
      tenantId: TENANT, tenantName: 'Salvador', email: 'ana@acme.com', subjectKey: 'companies/acme', actor: FISCAL,
    });

    expect(result.created).toBe(false);
    expect(accounts.createAccount).not.toHaveBeenCalled();
    expect(fake.invites).toEqual([]);
  });

  it('recusa sujeito que não é de uma tela-sujeito, ou que não existe', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.records.set('invoices/nf1', { number: 'NF-1' });
    const { accounts } = accountsWith();
    const invite = makeInvitePortalUserUseCase(accessDeps(fake, accounts).deps);
    const base = { tenantId: TENANT, tenantName: 'Salvador', email: 'ana@acme.com', actor: FISCAL };

    await expect(invite.execute({ ...base, subjectKey: 'invoices/nf1' })).rejects.toThrow('@core.tenant/portal.subject.invalid');
    await expect(invite.execute({ ...base, subjectKey: 'companies/missing' })).rejects.toThrow('@core.tenant/portal.subject.invalid');
    await expect(invite.execute({ ...base, email: 'sem-arroba', subjectKey: 'companies/acme' })).rejects.toThrow('@core.tenant/portal.email.invalid');
  });

  it('o vínculo novo deixa linha na Auditoria, com quem convidou e de onde', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.records.set('companies/acme', { name: 'Acme' });
    const { accounts } = accountsWith();
    const { deps, audited } = accessDeps(fake, accounts);

    await makeInvitePortalUserUseCase(deps).execute({
      tenantId: TENANT, tenantName: 'Salvador', email: 'ana@acme.com', subjectKey: 'companies/acme', actor: FISCAL,
    });

    expect(audited).toEqual([{
      tenantId: TENANT, change: 'granted', email: 'ana@acme.com', subjectKey: 'companies/acme', actor: FISCAL, origin: 'settings',
    }]);
  });
});

describe('convite por automação', () => {
  const MOTOR = { userId: 'workflow-engine', userName: '@core.automation/run.actor' };
  const automation = { tenantId: TENANT, tenantName: 'Salvador', actor: MOTOR, origin: 'automation' as const, workflowId: 'wf-cred' };

  it('dá o mesmo convite da tela: a mesma conta, a mesma marca, o mesmo vínculo', async () => {
    const manual = makeFakePortalRepository(withInvites(CITY_SCREENS));
    const automated = makeFakePortalRepository(withInvites(CITY_SCREENS));
    for (const fake of [manual, automated]) fake.records.set('companies/acme', { name: 'Acme' });

    const viaSettings = await makeInvitePortalUserUseCase(accessDeps(manual, accountsWith().accounts).deps).execute({
      tenantId: TENANT, tenantName: 'Salvador', email: 'ana@acme.com', subjectKey: 'companies/acme', actor: FISCAL,
    });
    const viaFlow = await makeInvitePortalUserUseCase(accessDeps(automated, accountsWith().accounts).deps).execute({
      ...automation, email: 'ana@acme.com', subjectKey: 'companies/acme',
    });

    expect(viaFlow).toEqual(viaSettings);
    expect(automated.users.get(viaFlow.userId)).toEqual(manual.users.get(viaSettings.userId));
    expect(automated.invites).toEqual(manual.invites);
  });

  it('só convida para a tela que declara portal.invites.automation — a tela, e não quem dispara, abre a porta', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.records.set('companies/acme', { name: 'Acme' });
    const { accounts } = accountsWith();
    const { deps, quotaUsed } = accessDeps(fake, accounts);

    await expect(makeInvitePortalUserUseCase(deps).execute({ ...automation, email: 'ana@acme.com', subjectKey: 'companies/acme' }))
      .rejects.toThrow('@core.tenant/portal.invite.automation-closed');
    expect(accounts.createAccount).not.toHaveBeenCalled();
    expect(fake.invites).toEqual([]);
    expect(quotaUsed()).toBe(0);
  });

  it('é idempotente por (e-mail, sujeito): rodar de novo não escreve, não conta no limite e não audita', async () => {
    const fake = makeFakePortalRepository(withInvites(CITY_SCREENS));
    fake.records.set('companies/acme', { name: 'Acme' });
    const { accounts } = accountsWith();
    const { deps, audited, quotaUsed } = accessDeps(fake, accounts);
    const invite = makeInvitePortalUserUseCase(deps);
    const input = { ...automation, email: 'ana@acme.com', subjectKey: 'companies/acme' };

    const first = await invite.execute(input);
    (accounts.findUserIdByEmail as ReturnType<typeof vi.fn>).mockResolvedValue({ userId: first.userId, displayName: null });
    const grant = vi.spyOn(fake.repo, 'grantSubject');
    const second = await invite.execute({ ...input, email: ' ANA@acme.com' });

    expect(first).toEqual({ userId: 'uid-ana@acme.com', created: true, granted: true });
    expect(second).toEqual({ userId: 'uid-ana@acme.com', created: false, granted: false });
    expect(grant).not.toHaveBeenCalled();
    expect(quotaUsed()).toBe(1);
    expect(audited).toHaveLength(1);
    expect(audited[0]).toMatchObject({ origin: 'automation', workflowId: 'wf-cred', actor: MOTOR });
  });

  it('o convite NOVO de quem já é convidado de outro sujeito vincula e conta', async () => {
    const fake = makeFakePortalRepository(withInvites(CITY_SCREENS));
    fake.records.set('companies/acme', { name: 'Acme' });
    fake.records.set('companies/beta', { name: 'Beta' });
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/beta'] });
    const { accounts } = accountsWith({ 'ana@acme.com': 'ana' });
    const { deps, quotaUsed } = accessDeps(fake, accounts);

    const result = await makeInvitePortalUserUseCase(deps).execute({ ...automation, email: 'ana@acme.com', subjectKey: 'companies/acme' });

    expect(result).toEqual({ userId: 'ana', created: false, granted: true });
    expect(fake.users.get('ana')?.subjectKeys).toEqual(['companies/beta', 'companies/acme']);
    expect(quotaUsed()).toBe(1);
  });

  it('esgotado o limite da hora, recusa ANTES de criar a conta', async () => {
    const fake = makeFakePortalRepository(withInvites(CITY_SCREENS));
    fake.records.set('companies/acme', { name: 'Acme' });
    const { accounts } = accountsWith();
    const { deps } = accessDeps(fake, accounts, { quota: 0 });

    await expect(makeInvitePortalUserUseCase(deps).execute({ ...automation, email: 'ana@acme.com', subjectKey: 'companies/acme' }))
      .rejects.toThrow('@core.tenant/portal.invite.rate-limited');
    expect(accounts.createAccount).not.toHaveBeenCalled();
    expect(fake.invites).toEqual([]);
  });

  it('o nome informado pela automação é o que o escritório lista enquanto o convidado não informa o dele', async () => {
    const fake = makeFakePortalRepository(withInvites(CITY_SCREENS));
    fake.records.set('companies/acme', { name: 'Acme' });
    const { deps } = accessDeps(fake, accountsWith().accounts);

    const result = await makeInvitePortalUserUseCase(deps).execute({
      ...automation, email: 'ana@acme.com', subjectKey: 'companies/acme', displayName: '  Ana Souza ',
    });

    expect(fake.users.get(result.userId)?.displayName).toBe('Ana Souza');
  });

  it('a falha da Auditoria não desfaz o convite', async () => {
    const fake = makeFakePortalRepository(withInvites(CITY_SCREENS));
    fake.records.set('companies/acme', { name: 'Acme' });
    const { deps } = accessDeps(fake, accountsWith().accounts);
    deps.audit = async () => { throw new Error('auditoria fora do ar'); };

    const result = await makeInvitePortalUserUseCase(deps).execute({ ...automation, email: 'ana@acme.com', subjectKey: 'companies/acme' });

    expect(result.granted).toBe(true);
  });
});

describe('revogação do portal', () => {
  const MOTOR = { userId: 'workflow-engine', userName: '@core.automation/run.actor' };
  const setup = () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme', 'companies/beta'] });
    const { accounts } = accountsWith({ 'ana@acme.com': 'ana' });
    const access = accessDeps(fake, accounts);
    return { fake, accounts, ...access, revoke: makeRevokePortalUserUseCase(access.deps) };
  };
  const base = { tenantId: TENANT, actor: MOTOR, origin: 'automation' as const, workflowId: 'wf-cred' };

  it('pelo e-mail, tira só aquele sujeito, e audita', async () => {
    const { fake, revoke, audited } = setup();

    const result = await revoke.execute({ ...base, guest: { email: 'Ana@Acme.com' }, subjectKey: 'companies/acme' });

    expect(result).toEqual({ userId: 'ana', revoked: true });
    expect(fake.users.get('ana')?.subjectKeys).toEqual(['companies/beta']);
    expect(audited).toEqual([expect.objectContaining({ change: 'revoked', email: 'ana@acme.com', subjectKey: 'companies/acme' })]);
  });

  it('com allSubjects, o convite inteiro — mas só de quem tem aquele sujeito', async () => {
    const { fake, revoke } = setup();

    expect(await revoke.execute({ ...base, guest: { email: 'ana@acme.com' }, subjectKey: 'companies/other', allSubjects: true }))
      .toEqual({ userId: 'ana', revoked: false });
    expect(fake.users.has('ana')).toBe(true);

    expect(await revoke.execute({ ...base, guest: { email: 'ana@acme.com' }, subjectKey: 'companies/beta', allSubjects: true }))
      .toEqual({ userId: 'ana', revoked: true });
    expect(fake.users.has('ana')).toBe(false);
  });

  it('é idempotente: quem não tem o sujeito, ou nem conta tem, volta sem escrever nem auditar', async () => {
    const { revoke, audited } = setup();

    expect(await revoke.execute({ ...base, guest: { email: 'ana@acme.com' }, subjectKey: 'companies/zeta' }))
      .toEqual({ userId: 'ana', revoked: false });
    expect(await revoke.execute({ ...base, guest: { email: 'ninguem@acme.com' }, subjectKey: 'companies/acme' }))
      .toEqual({ userId: null, revoked: false });
    expect(audited).toEqual([]);
  });

  it('não pede portal.invites: recolher nunca expõe nada', async () => {
    const { revoke } = setup();
    expect((await revoke.execute({ ...base, guest: { email: 'ana@acme.com' }, subjectKey: 'companies/acme' })).revoked).toBe(true);
  });

  it('recusa e-mail inválido com erro nomeado', async () => {
    const { revoke } = setup();
    await expect(revoke.execute({ ...base, guest: { email: 'sem-arroba' }, subjectKey: 'companies/acme' }))
      .rejects.toThrow('@core.tenant/portal.email.invalid');
  });

  it('pela tela, sem sujeito, o convite inteiro', async () => {
    const { fake, revoke, audited } = setup();

    await revoke.execute({ tenantId: TENANT, guest: { userId: 'ana' }, subjectKey: null, actor: FISCAL });

    expect(fake.users.has('ana')).toBe(false);
    expect(audited).toEqual([expect.objectContaining({ change: 'revoked', subjectKey: null, origin: 'settings' })]);
  });
});

describe('documento compartilhado', () => {
  const setup = async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.records.set('companies/acme', { name: 'Acme' });
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    fake.users.set('bia', { userId: 'bia', email: 'bia@globex.com', displayName: 'Bia', subjectKeys: ['companies/globex'] });
    fake.records.set('invoices/nf1', { number: 'NF-1', companyId: 'acme' });
    await makeProjectPortalRecordUseCase(fake.repo).execute({
      tenantId: TENANT, collection: 'invoices', recordId: 'nf1', data: { number: 'NF-1', companyId: 'acme' },
    });
    fake.documents.set('invoices/nf1/d1', { name: 'nota.pdf', url: 'https://files/nota.pdf', portalShared: true });
    fake.documents.set('invoices/nf1/d2', { name: 'interno.pdf', url: 'https://files/interno.pdf', portalShared: false });
    return { fake, url: makeGetPortalDocumentUrlUseCase(fake.repo, makeFakeRecordDocumentLinks(fake.documents, TENANT).links) };
  };

  it('entrega a URL a quem está no audience, só do documento compartilhado', async () => {
    const { url } = await setup();
    const input = { tenantId: TENANT, userId: 'ana', projectionId: 'invoices__nf1' };
    expect(await url.execute({ ...input, documentId: 'd1' })).toBe('https://files/nota.pdf');
    await expect(url.execute({ ...input, documentId: 'd2' })).rejects.toThrow('@core.tenant/portal.document.unavailable');
  });

  it('recusa quem é de outra empresa, com a mesma resposta', async () => {
    const { url } = await setup();
    await expect(url.execute({ tenantId: TENANT, userId: 'bia', projectionId: 'invoices__nf1', documentId: 'd1' }))
      .rejects.toThrow('@core.tenant/portal.document.unavailable');
  });
});

describe('documento compartilhado com link curto (portal.documentLinks)', () => {
  const NOW = new Date('2026-10-26T12:00:00.000Z');
  const signedScreens = (documentLinks: { expiresInMinutes: number } | null) => CITY_SCREENS.map((screen) => (
    screen.id === 'invoices' ? { ...screen, portal: { ...screen.portal!, ...(documentLinks ? { documentLinks } : {}) } } : screen
  )) as typeof CITY_SCREENS;

  const setup = async (documentLinks: { expiresInMinutes: number } | null = { expiresInMinutes: 5 }) => {
    const fake = makeFakePortalRepository(signedScreens(documentLinks));
    fake.records.set('companies/acme', { name: 'Acme' });
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    fake.records.set('invoices/nf1', { number: 'NF-1', companyId: 'acme' });
    await makeProjectPortalRecordUseCase(fake.repo).execute({
      tenantId: TENANT, collection: 'invoices', recordId: 'nf1', data: { number: 'NF-1', companyId: 'acme' },
    });
    const files = makeFakeRecordDocumentLinks(fake.documents, TENANT);
    files.attach('invoices', 'nf1', 'd1', { portalShared: true, portalSharedAt: 'antes' });
    const url = makeGetPortalDocumentUrlUseCase(fake.repo, files.links, () => NOW);
    const input = { tenantId: TENANT, userId: 'ana', projectionId: 'invoices__nf1', documentId: 'd1' };
    return { fake, files, url, input };
  };

  it('entrega a URL assinada, com a validade declarada — nunca o link permanente', async () => {
    const { fake, files, url, input } = await setup();
    const permanent = String(fake.documents.get('invoices/nf1/d1')?.url);

    const delivered = await url.execute(input);

    expect(delivered).toContain('https://signed.test/');
    expect(delivered).not.toBe(permanent);
    expect(files.signed).toEqual([{
      storagePath: 'tenants/salvador/invoices/nf1/d1.pdf',
      fileName: 'd1.pdf',
      expiresAt: new Date('2026-10-26T12:05:00.000Z'),
    }]);
  });

  it('o token permanente que pode ter saído é trocado na primeira abertura, e o novo fica selado', async () => {
    const { fake, files, url, input } = await setup();
    const permanent = String(fake.documents.get('invoices/nf1/d1')?.url);

    await url.execute(input);

    expect(files.opens(permanent)).toBe(false);
    const after = fake.documents.get('invoices/nf1/d1')!;
    expect(files.opens(String(after.url))).toBe(true);
    expect(after.portalLinkSeal).toBe(new URL(String(after.url)).searchParams.get('token'));
  });

  it('a validade fora do intervalo cai na padrão — nunca no link permanente', async () => {
    const { files, url, input } = await setup({ expiresInMinutes: 600 });
    await url.execute(input);
    expect(files.signed[0].expiresAt).toEqual(new Date('2026-10-26T12:10:00.000Z'));
  });

  it('revogado o convite, nenhum link novo sai', async () => {
    const { fake, files, url, input } = await setup();
    fake.users.delete('ana');
    await expect(url.execute(input)).rejects.toThrow('@core.tenant/portal.document.unavailable');
    expect(files.signed).toHaveLength(0);
  });

  it('o documento sem arquivo na pasta do registro não é assinado — o caminho é dado do cliente', async () => {
    const { fake, files, url, input } = await setup();
    fake.documents.set('invoices/nf1/d1', { ...fake.documents.get('invoices/nf1/d1'), storagePath: 'tenants/outro/invoices/nf1/d1.pdf' });
    await expect(url.execute(input)).rejects.toThrow('@core.tenant/portal.document.unavailable');
    expect(files.signed).toHaveLength(0);
  });

  it('a troca que falha não segura o link curto', async () => {
    const { files, fake, input } = await setup();
    const url = makeGetPortalDocumentUrlUseCase(
      fake.repo,
      { ...files.links, rotate: async () => { throw new Error('storage fora'); } },
      () => NOW,
    );
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(url.execute(input)).resolves.toContain('https://signed.test/');
    error.mockRestore();
  });

  it('sem a declaração sai o link permanente, como antes — e o selo cai, porque o token saiu', async () => {
    const { fake, files, url, input } = await setup(null);
    await files.links.seal({ tenantId: TENANT, collection: 'invoices', recordId: 'nf1', documentId: 'd1' });
    const permanent = String(fake.documents.get('invoices/nf1/d1')?.url);

    expect(await url.execute(input)).toBe(permanent);
    expect(files.signed).toHaveLength(0);
    expect(fake.documents.get('invoices/nf1/d1')).not.toHaveProperty('portalLinkSeal');
  });

  it('sem a declaração e sem selo, nada é gravado — quem não usa o recurso não paga por ele', async () => {
    const { fake, url, input } = await setup(null);
    const before = { ...fake.documents.get('invoices/nf1/d1') };
    await url.execute(input);
    expect(fake.documents.get('invoices/nf1/d1')).toEqual(before);
  });
});

describe('contexto do portal', () => {
  it('só as telas do portal, e só com os campos expostos', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });

    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value.toUpperCase(),
    });

    expect(context.screens.map((screen) => screen.id)).toEqual(['companies', 'invoices', 'invoiceItems']);
    const invoices = context.screens.find((screen) => screen.id === 'invoices');
    expect(invoices?.fields.map((field) => field.key)).toEqual(['number', 'amount', 'companyId']);
    expect(invoices?.titlePlural).toBe('INVOICES');
    expect(invoices?.parent).toEqual({ collection: 'companies' });
    expect(context.screens.find((screen) => screen.id === 'companies')?.parent).toBeNull();
  });

  it('a frase do registro novo (`titleNew`) vai no idioma do convidado; sem ela, nada (#56)', async () => {
    const screens = CITY_SCREENS.map((one) => (one.id === 'invoices' ? { ...one, titleNew: '@acme/invoice.new' } : one));
    const fake = makeFakePortalRepository(screens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });

    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR',
      resolve: (value) => (value === '@acme/invoice.new' ? 'Nova fatura' : value),
    });

    expect(context.screens.find((screen) => screen.id === 'invoices')?.titleNew).toBe('Nova fatura');
    expect(context.screens.find((screen) => screen.id === 'companies')).not.toHaveProperty('titleNew');
  });

  describe('o nome dos tipos de documento (#69)', () => {
    const TYPES = [
      { key: 'acme_signed_receipt', label: '@acme.crm/option.signed-receipt' },
      { key: 'Contrato', label: 'Contrato' },
      { key: 'Parecer', label: 'Parecer interno do sócio' },
    ];
    const resolve = (value: string) => (value === '@acme.crm/option.signed-receipt' ? 'Recibo assinado' : value);
    const contextOf = async (documents: boolean) => {
      const screens = CITY_SCREENS.map((one) => (one.id === 'invoices' ? { ...one, portal: { ...one.portal!, documents } } : one));
      const fake = makeFakePortalRepository(screens);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      return makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve, documentTypes: TYPES,
      });
    };

    it('vai só o tipo de rótulo REFERÊNCIA, traduzido — o texto que o escritório digitou não sai para o convidado', async () => {
      expect((await contextOf(true)).documentTypeLabels).toEqual({ acme_signed_receipt: 'Recibo assinado' });
    });

    it('sem tela que mostre documentos ao convidado, não vai nada', async () => {
      expect(await contextOf(false)).not.toHaveProperty('documentTypeLabels');
    });

    it('o seletor de upload continua recebendo os rótulos traduzidos', async () => {
      const screens = CITY_SCREENS.map((one) => (one.id === 'invoices'
        ? { ...one, portal: { ...one.portal!, documents: true, uploads: { types: ['acme_signed_receipt'] } } }
        : one));
      const fake = makeFakePortalRepository(screens);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      const context = await makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve, documentTypes: TYPES,
      });
      expect(context.screens.find((screen) => screen.id === 'invoices')?.uploads)
        .toEqual({ types: [{ key: 'acme_signed_receipt', label: 'Recibo assinado' }] });
    });
  });

  it('o campo de título vai à casca só quando está entre os expostos (#55)', async () => {
    const screens = CITY_SCREENS.map((one) => {
      if (one.id === 'invoices') return { ...one, titleFieldKey: 'number' };
      if (one.id === 'companies') return { ...one, titleFieldKey: 'secretField' };
      return one;
    });
    const fake = makeFakePortalRepository(screens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });

    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
    });

    expect(context.screens.find((screen) => screen.id === 'invoices')?.titleFieldKey).toBe('number');
    expect(context.screens.find((screen) => screen.id === 'companies')).not.toHaveProperty('titleFieldKey');
  });

  it('entrega só as views de extensão de coleções expostas', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    const view = (collection: string) => ({ pluginId: 'com.acme', viewKey: `v-${collection}`, collection, surface: 'list' as const, source: 'x' });

    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
      extensionViews: { views: [view('invoices'), view('inspections')], bundles: [{ locale: 'pt-BR', namespace: 'com.acme', messages: {} }] },
    });

    expect(context.views.map((one) => one.collection)).toEqual(['invoices']);
    expect(context.bundles).toHaveLength(1);
  });

  it('entrega a tradução dos componentes do kernel mesmo sem view de extensão (#57)', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    const coreUi = { locale: 'pt-BR', namespace: 'core.ui', messages: { 'select.placeholder': 'Selecione...' } };

    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
      extensionViews: { views: [], bundles: [{ locale: 'pt-BR', namespace: 'com.acme', messages: {} }], kernelBundles: [coreUi] },
    });

    expect(context.views).toEqual([]);
    expect(context.bundles).toEqual([coreUi]);
  });

  it('entrega os temas instalados, mesmo sem view de extensão', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    const theme = { id: 'indigo', point: 'theme.definition', apiVersion: '1.0.0', pluginId: 'com.acme.theme', metadata: { id: 'indigo', name: 'Indigo', extends: 'dark' } };

    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
      themes: [theme],
    });

    expect(context.views).toEqual([]);
    expect(context.themes).toEqual([theme]);
  });

  it('monta o menu: telas de topo e páginas de extensão, na ordem e sem o que o escritório escondeu', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    fake.homeSettings.welcome = 'Bem-vindo';
    fake.homeSettings.menu = { order: ['page.com.acme.statement'], hidden: ['page.com.acme.hidden'] };
    const page = (key: string, order?: number) => ({
      pluginId: 'com.acme', viewKey: key, key, title: `@com.acme/${key}`, icon: 'file', surface: 'page' as const, source: 'x', order,
    });

    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value.toUpperCase(),
      extensionViews: {
        views: [
          page('statement', 50), page('hidden'), page('schedule', 1),
          { pluginId: 'com.acme', viewKey: 'w', key: 'pending', surface: 'widget' as const, source: 'x' },
        ],
        bundles: [],
      },
    });

    // As notas e os itens têm pai exposto: não são raiz. A página que o escritório ordenou vem primeiro.
    expect(context.home.menu.map((entry) => entry.id)).toEqual(['page.com.acme.statement', 'companies', 'page.com.acme.schedule']);
    expect(context.home.menu[0]).toMatchObject({ kind: 'page', title: '@COM.ACME/STATEMENT', viewKey: 'statement' });
    expect(context.home.widgets.map((entry) => entry.id)).toEqual(['com.acme.pending']);
    expect(context.home.welcome).toBe('Bem-vindo');
    expect(context.home.view).toBeNull();
  });

  describe('o cartão declarado da home (`portalWidgetSpec`)', () => {
    const declared = (key: string, spec: unknown, order?: number) => ({
      pluginId: 'com.acme.portal', key, title: `@com.acme.portal/${key}`, spec: spec as never, ...(order !== undefined ? { order } : {}),
    });
    const contextWith = async (widgets: ReturnType<typeof declared>[], hidden: string[] = []) => {
      const fake = makeFakePortalRepository(CITY_SCREENS);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme', 'companies/beta'] });
      fake.homeSettings.widgets = { order: [], hidden };
      return makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value.toUpperCase(),
        extensionViews: {
          views: [{ pluginId: 'com.acme', viewKey: 'w', key: 'code', surface: 'widget' as const, source: 'x', order: 20 }],
          bundles: [],
          widgets,
        },
      });
    };

    it('chega junto dos cartões de código, na ordem sugerida, com o texto no idioma do convidado — sem pedir confiança de código', async () => {
      const context = await contextWith([
        declared('due', { body: [{ type: 'records', collection: 'invoices', when: 'amount > 100', empty: '@com.acme.portal/none' }] }, 10),
      ]);

      expect(context.home.widgets).toEqual([
        {
          id: 'com.acme.portal.due',
          title: '@COM.ACME.PORTAL/DUE',
          pluginId: 'com.acme.portal',
          spec: { body: [{ type: 'records', collection: 'invoices', when: 'amount > 100', empty: '@COM.ACME.PORTAL/NONE' }] },
        },
        { id: 'com.acme.code', title: '', pluginId: 'com.acme', viewKey: 'w' },
      ]);
      // O cartão declarado não traz código: nada dele entra nas views nem nos textos que a casca compila.
      expect(context.views.map((view) => view.viewKey)).toEqual(['w']);
    });

    it('o escritório esconde o declarado como esconde qualquer cartão', async () => {
      const context = await contextWith(
        [declared('due', { body: [{ type: 'count', collection: 'invoices' }] })],
        ['com.acme.portal.due'],
      );
      expect(context.home.widgets.map((entry) => entry.id)).toEqual(['com.acme.code']);
    });

    it('nada do que não saiu chega ao convidado: o filtro por campo interno e a tela fora do portal levam o nó inteiro', async () => {
      const context = await contextWith([
        declared('mixed', {
          body: [
            { type: 'count', collection: 'invoices', when: 'auditNote == "flagged"' },
            { type: 'records', collection: 'inspections' },
            { type: 'records', collection: 'invoices', card: [{ type: 'title' }, { type: 'field', field: 'auditNote' }] },
          ],
        }),
        declared('internal', { body: [{ type: 'text', text: '@com.acme.portal/due' }, { type: 'count', collection: 'inspections' }] }),
      ]);

      const mixed = context.home.widgets.find((entry) => entry.id === 'com.acme.portal.mixed');
      expect(mixed?.spec).toEqual({ body: [{ type: 'records', collection: 'invoices', card: [{ type: 'title' }] }] });
      expect(context.home.widgets.some((entry) => entry.id === 'com.acme.portal.internal')).toBe(false);
      expect(JSON.stringify(context.home)).not.toContain('auditNote');
      expect(JSON.stringify(context.home)).not.toContain('inspections');
    });

    it('o campo de arquivo retido pelo link curto também não pode ser lido pelo widget', async () => {
      const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices' && screen.portal
        ? {
          ...screen,
          fields: [...screen.fields, { key: 'receipt', label: 'receipt', type: 'file' }],
          portal: { ...screen.portal, fields: [...screen.portal.fields, 'receipt'], documentLinks: { expiresInMinutes: 10 } },
        }
        : screen));
      const fake = makeFakePortalRepository(screens);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      const context = await makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
        extensionViews: {
          views: [],
          bundles: [],
          widgets: [declared('receipts', { body: [{ type: 'count', collection: 'invoices', when: 'receipt != null' }, { type: 'count', collection: 'invoices' }] })],
        },
      });
      expect(context.home.widgets[0]?.spec).toEqual({ body: [{ type: 'count', collection: 'invoices' }] });
    });
  });

  describe('a página declarada do menu (`portalPageSpec`) e o texto em Markdown', () => {
    const LAW = '@br.gov.dte.legislacao/portal.legislacao';
    const HELP = '@com.acme.portal/portal.help';
    const page = (key: string, spec: unknown, extra: { order?: number; icon?: string } = {}) => ({
      pluginId: 'com.acme.portal', key, title: `@com.acme.portal/${key}`, spec: spec as never, ...extra,
    });
    const bundle = (namespace: string, locale: string, messages: Record<string, string>) => ({ locale, namespace, messages });
    const contextOf = async (
      fake: ReturnType<typeof makeFakePortalRepository>,
      input: { tenantId?: string; pages?: ReturnType<typeof page>[]; bundles?: ReturnType<typeof bundle>[]; locale?: string; codePage?: boolean },
    ) => makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: input.tenantId ?? TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: '', resolve: (value) => value,
      extensionViews: {
        views: input.codePage ? [{ pluginId: 'com.acme.portal', viewKey: 'lawView', key: 'law', surface: 'page' as const, source: 'x' }] : [],
        bundles: [],
        pages: input.pages ?? [page('law', { body: [{ type: 'markdown', content: LAW }] })],
      },
      content: { bundles: input.bundles ?? [], locale: input.locale ?? 'pt-BR' },
    });
    const fakeWithGuest = () => {
      const fake = makeFakePortalRepository(CITY_SCREENS);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      return fake;
    };
    const lawPage = (context: Awaited<ReturnType<typeof contextOf>>) =>
      context.home.menu.find((entry) => entry.id === 'page.com.acme.portal.law');

    it('entra no menu depois das telas, com a árvore e o texto já resolvido — sem view nem código', async () => {
      const context = await contextOf(fakeWithGuest(), {
        bundles: [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.legislacao': '# Lei 1/2026\n\nArt. 1º' })],
      });

      expect(context.home.menu.at(-1)).toEqual({
        id: 'page.com.acme.portal.law',
        kind: 'page',
        title: '@com.acme.portal/law',
        icon: 'apps',
        pluginId: 'com.acme.portal',
        spec: { body: [{ type: 'markdown', content: '# Lei 1/2026\n\nArt. 1º' }] },
      });
      expect(context.views).toEqual([]);
      expect(context.bundles).toEqual([]);
    });

    it('dois escritórios, dois textos: cada um lê a lei do pacote que instalou', async () => {
      const fake = fakeWithGuest();
      const salvador = await contextOf(fake, {
        tenantId: 'salvador',
        bundles: [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.legislacao': 'Lei de Salvador' })],
      });
      const recife = await contextOf(fake, {
        tenantId: 'recife',
        bundles: [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.legislacao': 'Lei do Recife' })],
      });

      expect(lawPage(salvador)?.spec).toEqual({ body: [{ type: 'markdown', content: 'Lei de Salvador' }] });
      expect(lawPage(recife)?.spec).toEqual({ body: [{ type: 'markdown', content: 'Lei do Recife' }] });
    });

    it('o texto editado pelo escritório vence o do pacote no mesmo idioma, e só no escritório que o editou', async () => {
      const fake = fakeWithGuest();
      fake.portalTexts.set('salvador', [{ ref: LAW, texts: { 'pt-BR': 'Lei de Salvador, corrigida hoje' } }]);
      const bundles = [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.legislacao': 'Lei do pacote' })];

      const edited = await contextOf(fake, { tenantId: 'salvador', bundles });
      const other = await contextOf(fake, { tenantId: 'recife', bundles });

      expect(lawPage(edited)?.spec).toEqual({ body: [{ type: 'markdown', content: 'Lei de Salvador, corrigida hoje' }] });
      expect(lawPage(other)?.spec).toEqual({ body: [{ type: 'markdown', content: 'Lei do pacote' }] });
    });

    it('apagar a edição volta ao texto do pacote', async () => {
      const fake = fakeWithGuest();
      const bundles = [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.legislacao': 'Lei do pacote' })];
      fake.portalTexts.set(TENANT, [{ ref: LAW, texts: { 'pt-BR': 'Editada' } }]);
      expect(lawPage(await contextOf(fake, { bundles }))?.spec?.body).toEqual([{ type: 'markdown', content: 'Editada' }]);

      fake.portalTexts.delete(TENANT);
      expect(lawPage(await contextOf(fake, { bundles }))?.spec?.body).toEqual([{ type: 'markdown', content: 'Lei do pacote' }]);
    });

    it('a edição em outro idioma não passa por cima do texto do pacote no idioma de quem lê', async () => {
      const fake = fakeWithGuest();
      fake.portalTexts.set(TENANT, [{ ref: LAW, texts: { en: 'Edited in English' } }]);
      const bundles = [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.legislacao': 'Lei do pacote' })];

      expect(lawPage(await contextOf(fake, { bundles, locale: 'pt-BR' }))?.spec?.body)
        .toEqual([{ type: 'markdown', content: 'Lei do pacote' }]);
      expect(lawPage(await contextOf(fake, { bundles, locale: 'en' }))?.spec?.body)
        .toEqual([{ type: 'markdown', content: 'Edited in English' }]);
    });

    it('sem pacote nenhum com a chave, a página não entra no menu — em vez de mostrar a referência crua', async () => {
      const context = await contextOf(fakeWithGuest(), {
        bundles: [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.outra': 'Outra lei' })],
        pages: [page('law', { body: [{ type: 'text', text: 'Legislação' }, { type: 'markdown', content: LAW }] })],
      });

      expect(lawPage(context)).toBeUndefined();
      expect(JSON.stringify(context.home)).not.toContain(LAW);
    });

    it('sem o texto no idioma de quem lê, vale a mesma queda do catálogo: o idioma-fonte', async () => {
      const context = await contextOf(fakeWithGuest(), {
        bundles: [bundle('br.gov.dte.legislacao', 'en', { 'portal.legislacao': 'Law' })],
      });
      expect(lawPage(context)?.spec?.body).toEqual([{ type: 'markdown', content: 'Law' }]);
    });

    it('o texto que o escritório escreveu basta, mesmo sem pacote com a chave', async () => {
      const fake = fakeWithGuest();
      fake.portalTexts.set(TENANT, [{ ref: LAW, texts: { 'pt-BR': 'Só do escritório' } }]);
      expect(lawPage(await contextOf(fake, {}))?.spec?.body).toEqual([{ type: 'markdown', content: 'Só do escritório' }]);
    });

    it('a edição só alcança o conteúdo do markdown — o título e o texto curto continuam os do catálogo', async () => {
      const fake = fakeWithGuest();
      fake.portalTexts.set(TENANT, [
        { ref: '@com.acme.portal/law', texts: { 'pt-BR': 'Título trocado' } },
        { ref: '@com.acme.portal/note', texts: { 'pt-BR': 'Nota trocada' } },
      ]);
      const context = await contextOf(fake, {
        bundles: [bundle('com.acme.portal', 'pt-BR', { 'portal.help': 'Ajuda' })],
        pages: [page('law', { body: [{ type: 'text', text: '@com.acme.portal/note' }, { type: 'markdown', content: HELP }] })],
      });

      expect(lawPage(context)).toMatchObject({
        title: '@com.acme.portal/law',
        spec: { body: [{ type: 'text', text: '@com.acme.portal/note' }, { type: 'markdown', content: 'Ajuda' }] },
      });
    });

    it('o portal sem markdown não lê os textos editados', async () => {
      const fake = fakeWithGuest();
      await contextOf(fake, { pages: [page('stats', { body: [{ type: 'count', collection: 'invoices' }] })] });
      expect(fake.portalTextReads).toEqual([]);

      await contextOf(fake, {});
      expect(fake.portalTextReads).toEqual([TENANT]);
    });

    it('o escritório ordena e esconde a página declarada como qualquer página', async () => {
      const fake = fakeWithGuest();
      const bundles = [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.legislacao': 'Lei' }), bundle('com.acme.portal', 'pt-BR', { 'portal.help': 'Ajuda' })];
      const pages = [
        page('law', { body: [{ type: 'markdown', content: LAW }] }, { order: 1 }),
        page('help', { body: [{ type: 'markdown', content: HELP }] }, { order: 2, icon: 'help' }),
      ];
      fake.homeSettings.menu = { order: ['page.com.acme.portal.help'], hidden: ['page.com.acme.portal.law'] };

      const context = await contextOf(fake, { pages, bundles });
      const pageIds = context.home.menu.filter((entry) => entry.kind === 'page').map((entry) => entry.id);
      expect(pageIds).toEqual(['page.com.acme.portal.help']);
      expect(context.home.menu[0]).toMatchObject({ id: 'page.com.acme.portal.help', icon: 'help' });
    });

    it('a página de código de mesma entrada vence a declarada — o menu não repete a entrada', async () => {
      const context = await contextOf(fakeWithGuest(), {
        codePage: true,
        bundles: [bundle('br.gov.dte.legislacao', 'pt-BR', { 'portal.legislacao': 'Lei' })],
      });
      const entries = context.home.menu.filter((entry) => entry.id === 'page.com.acme.portal.law');
      expect(entries).toEqual([expect.objectContaining({ viewKey: 'lawView' })]);
      expect(entries[0]).not.toHaveProperty('spec');
    });

    it('o cartão da home também desenha markdown, e some quando o texto não existe', async () => {
      const fake = fakeWithGuest();
      const context = await makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: '', resolve: (value) => value,
        extensionViews: {
          views: [],
          bundles: [],
          widgets: [
            { pluginId: 'com.acme.portal', key: 'notice', spec: { body: [{ type: 'markdown', content: HELP }] } as never },
            { pluginId: 'com.acme.portal', key: 'gone', spec: { body: [{ type: 'markdown', content: LAW }] } as never },
            { pluginId: 'com.acme.portal', key: 'literal', spec: { body: [{ type: 'markdown', content: '**não é referência**' }] } as never },
          ],
        },
        content: { bundles: [bundle('com.acme.portal', 'pt-BR', { 'portal.help': '**Aviso**' })], locale: 'pt-BR' },
      });

      expect(context.home.widgets).toEqual([
        { id: 'com.acme.portal.notice', title: '', pluginId: 'com.acme.portal', spec: { body: [{ type: 'markdown', content: '**Aviso**' }] } },
      ]);
    });
  });

  describe('o desenho declarado (`portal.template`)', () => {
    const withTemplate = (template: unknown): PortalScreen[] => CITY_SCREENS.map((screen) =>
      (screen.id === 'invoices' && screen.portal
        ? { ...screen, portal: { ...screen.portal, template: template as NonNullable<PortalScreen['portal']>['template'] } }
        : screen));

    const contextOf = async (screens: PortalScreen[]) => {
      const fake = makeFakePortalRepository(screens);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      return makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value.toUpperCase(),
      });
    };

    it('sem declaração, a tela não leva template — o portal de sempre', async () => {
      const context = await contextOf(CITY_SCREENS);
      expect(context.screens.every((screen) => !('template' in screen))).toBe(true);
    });

    it('nada do que não saiu do escritório chega ao convidado, e todo texto vai no idioma dele', async () => {
      const context = await contextOf(withTemplate({
        card: {
          layout: 'grid',
          accent: { field: 'auditNote' },
          body: [
            { type: 'field', field: 'amount', variant: 'strong', label: '@acme/total' },
            { type: 'field', field: 'auditNote' },
            { type: 'text', text: '@acme/flagged', tone: 'danger', hiddenWhen: 'auditNote == "ok"' },
            { type: 'text', text: '@acme/high', hiddenWhen: 'amount < 1000' },
          ],
        },
        detail: {
          body: [
            { type: 'section', title: '@acme/summary', children: [{ type: 'field', field: 'number', size: 'xl' }] },
            { type: 'fields', exclude: ['number', 'auditNote'] },
          ],
        },
      }));

      const template = context.screens.find((screen) => screen.id === 'invoices')?.template;
      expect(template).toEqual({
        card: {
          layout: 'grid',
          body: [
            { type: 'field', field: 'amount', variant: 'strong', label: '@ACME/TOTAL' },
            { type: 'text', text: '@ACME/HIGH', hiddenWhen: 'amount < 1000' },
          ],
        },
        detail: {
          body: [
            { type: 'section', title: '@ACME/SUMMARY', children: [{ type: 'field', field: 'number', size: 'xl' }] },
            { type: 'fields', exclude: ['number'] },
          ],
        },
      });
      expect(JSON.stringify(context.screens)).not.toContain('auditNote');
    });

    it('o desenho que só nomeava o que não saiu vira o padrão, e não um cartão vazio', async () => {
      const context = await contextOf(withTemplate({ card: { body: [{ type: 'field', field: 'auditNote' }] } }));
      expect(context.screens.find((screen) => screen.id === 'invoices')?.template).toBeUndefined();
    });
  });

  describe('a ordem da lista (`listOrder`)', () => {
    const contextOf = async (listOrder: unknown) => {
      const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices' ? { ...screen, listOrder } : screen));
      const fake = makeFakePortalRepository(screens);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      const context = await makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
      });
      return context.screens.find((screen) => screen.id === 'invoices');
    };

    it('sem declaração, a tela não leva ordem — a da projeção', async () => {
      expect(await contextOf(undefined)).not.toHaveProperty('listOrder');
    });

    it('só sai chave de campo exposto, e nunca o cadastro, que a projeção não guarda', async () => {
      const screen = await contextOf([
        { path: 'auditNote', dir: 'asc' },
        { path: 'amount', dir: 'desc' },
        { path: 'createdAt', dir: 'desc' },
        { path: 'number', dir: 'asc' },
      ]);
      expect(screen?.listOrder).toEqual([{ path: 'amount', dir: 'desc' }, { path: 'number', dir: 'asc' }]);
      expect(JSON.stringify(screen)).not.toContain('auditNote');
    });

    it('a ordem que só nomeava o que não saiu não vai junto', async () => {
      expect(await contextOf([{ path: 'auditNote', dir: 'asc' }])).not.toHaveProperty('listOrder');
    });
  });

  describe('onde o campo exposto é desenhado (`visibleIn`, #12)', () => {
    const contextOf = async (visibleIn: PortalScreen['fields'][number]['visibleIn']) => {
      const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices'
        ? { ...screen, fields: screen.fields.map((field) => (field.key === 'amount' ? { ...field, visibleIn } : field)) }
        : screen));
      const fake = makeFakePortalRepository(screens);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      const context = await makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
      });
      return context.screens.find((screen) => screen.id === 'invoices')!.fields.find((field) => field.key === 'amount');
    };

    it('sem visibleIn, ou com portal na lista, o campo exposto é desenhado como sempre', async () => {
      expect(await contextOf(undefined)).not.toHaveProperty('hidden');
      expect(await contextOf(['form', 'portal'])).not.toHaveProperty('hidden');
    });

    it('fora do portal, continua exposto — para o template que o nomeie — e sai do desenho padrão', async () => {
      expect(await contextOf(['form', 'card'])).toMatchObject({ key: 'amount', hidden: true });
    });
  });

  describe('opções de lista', () => {
    const select = (key: string, extra: Partial<PortalScreen['fields'][number]> = {}) =>
      ({ key, label: key, type: 'select', ...extra });
    const screensWith = (fields: PortalScreen['fields'], portal: NonNullable<PortalScreen['portal']>) =>
      CITY_SCREENS.map((screen) => (screen.id === 'invoices'
        ? { ...screen, fields: [...screen.fields, ...fields], portal: { ...screen.portal!, ...portal } }
        : screen));
    const contextOf = async (fake: ReturnType<typeof makeFakePortalRepository>) => {
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      const context = await makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value.toUpperCase(),
      });
      return context.screens.find((screen) => screen.id === 'invoices')!;
    };

    it('o campo exposto leva as opções da lista do escritório, com rótulo traduzido e cor', async () => {
      const fake = makeFakePortalRepository(screensWith(
        [select('kind', { lookupCollection: 'invoiceKinds' })],
        { subject: { field: 'companyId' }, fields: ['number', 'kind'] },
      ));
      fake.lookups.set('invoiceKinds', [{ key: 'service', label: '@acme/kind.service', color: 'success' }, { key: 'goods', label: 'Goods' }]);

      const invoices = await contextOf(fake);

      expect(invoices.fields.find((field) => field.key === 'kind')?.options).toEqual([
        { key: 'service', label: '@ACME/KIND.SERVICE', color: 'success' },
        { key: 'goods', label: 'GOODS' },
      ]);
    });

    it('criar e alterar levam as opções também — inclusive de campo que só se preenche', async () => {
      const fake = makeFakePortalRepository(screensWith(
        [select('kind', { lookupCollection: 'invoiceKinds' }), select('presence', { lookupCollection: 'presences' })],
        { subject: { field: 'companyId' }, fields: ['number', 'presence'], create: { fields: ['kind'] }, edit: { fields: ['presence'] } },
      ));
      fake.lookups.set('invoiceKinds', [{ key: 'service', label: 'Service' }]);
      fake.lookups.set('presences', [{ key: 'online', label: 'Online' }]);

      const invoices = await contextOf(fake);

      expect(invoices.create?.fields.find((field) => field.key === 'kind')?.options).toEqual([{ key: 'service', label: 'SERVICE' }]);
      expect(invoices.edit?.fields.find((field) => field.key === 'presence')?.options).toEqual([{ key: 'online', label: 'ONLINE' }]);
    });

    it('só as listas dos campos expostos são lidas', async () => {
      const fake = makeFakePortalRepository(screensWith(
        [select('kind', { lookupCollection: 'invoiceKinds' }), select('risk', { lookupCollection: 'riskLevels' })],
        { subject: { field: 'companyId' }, fields: ['number', 'kind'] },
      ));
      const read = vi.spyOn(fake.repo, 'getLookupOptions');

      await contextOf(fake);

      expect(read.mock.calls.map(([, collection]) => collection)).toEqual(['invoiceKinds']);
    });

    it('nunca lê como lista a coleção de uma tela, nem uma do sistema', async () => {
      const fake = makeFakePortalRepository(screensWith(
        [select('kind', { lookupCollection: 'inspections' }), select('who', { lookupCollection: 'portalUsers' })],
        { subject: { field: 'companyId' }, fields: ['number', 'kind', 'who'] },
      ));
      const read = vi.spyOn(fake.repo, 'getLookupOptions');

      const invoices = await contextOf(fake);

      expect(read).not.toHaveBeenCalled();
      expect(invoices.fields.find((field) => field.key === 'kind')?.options).toBeUndefined();
    });

    it('as declaradas no campo vêm antes, e a cor delas só sai em lista colorida', async () => {
      const declared = [{ key: 'urgent', label: 'Urgent', color: 'danger' }];
      const fake = makeFakePortalRepository(screensWith(
        [
          select('kind', { lookupCollection: 'invoiceKinds', options: declared }),
          select('flag', { options: declared, optionsColored: true }),
        ],
        { subject: { field: 'companyId' }, fields: ['number', 'kind', 'flag'] },
      ));
      fake.lookups.set('invoiceKinds', [{ key: 'urgent', label: 'Repetida' }, { key: 'normal', label: 'Normal' }]);

      const invoices = await contextOf(fake);

      expect(invoices.fields.find((field) => field.key === 'kind')?.options).toEqual([
        { key: 'urgent', label: 'URGENT' },
        { key: 'normal', label: 'NORMAL' },
      ]);
      expect(invoices.fields.find((field) => field.key === 'flag')?.options).toEqual([{ key: 'urgent', label: 'URGENT', color: 'danger' }]);
    });

    it('a lista do kernel leva só o que está gravado — o kernel não traz opção nenhuma', async () => {
      const fake = makeFakePortalRepository(screensWith(
        [select('docType', { lookupCollection: 'documentTypes' })],
        { subject: { field: 'companyId' }, fields: ['number', 'docType'] },
      ));

      expect((await contextOf(fake)).fields.find((field) => field.key === 'docType')?.options).toBeUndefined();

      fake.lookups.set('documentTypes', [{ key: 'Invoice', label: 'Invoice' }]);
      expect((await contextOf(fake)).fields.find((field) => field.key === 'docType')?.options)
        .toEqual([{ key: 'Invoice', label: 'INVOICE' }]);
    });

    it('a lista que falha ao ser lida não derruba o portal', async () => {
      const fake = makeFakePortalRepository(screensWith(
        [select('kind', { lookupCollection: 'invoiceKinds' })],
        { subject: { field: 'companyId' }, fields: ['number', 'kind'] },
      ));
      vi.spyOn(fake.repo, 'getLookupOptions').mockRejectedValue(new Error('unavailable'));

      const invoices = await contextOf(fake);

      expect(invoices.fields.find((field) => field.key === 'kind')?.options).toBeUndefined();
    });
  });

  describe('máscara e busca externa de quem preenche', () => {
    const ZIP_LOOKUP = { provider: 'com.acme/zip-lookup', map: { street: 'street' } };
    const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices'
      ? {
        ...screen,
        fields: [
          ...screen.fields,
          { key: 'zip', label: 'Zip', type: 'masked', mask: 'com.acme/zip', onChangeLookup: ZIP_LOOKUP },
          { key: 'street', label: 'Street', type: 'text' },
        ],
        portal: { ...screen.portal!, fields: ['number', 'zip', 'street'], create: { fields: ['zip', 'street'] }, edit: { fields: ['zip'] } },
      }
      : screen));
    const fieldInputs = {
      fieldRulePresets: [{ key: 'com.acme/zip', label: 'Zip', mask: { templates: ['#####-###'], inputMode: 'numeric' as const } }],
      lookupProviders: [{
        key: 'com.acme/zip-lookup',
        label: 'Zip lookup',
        request: { url: 'https://zip.example.com/{value}.json' },
        map: { street: 'logradouro' },
        errorMessage: '@com.acme/zip.failed',
      }],
    };
    const invoicesOf = async (inputs?: typeof fieldInputs) => {
      const fake = makeFakePortalRepository(screens);
      fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
      const context = await makeGetPortalContextUseCase(fake.repo).execute({
        tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR',
        resolve: (value) => value.toUpperCase(), fieldInputs: inputs,
      });
      return context.screens.find((screen) => screen.id === 'invoices')!;
    };

    it('criar e alterar levam o molde da máscara e o provedor resolvidos nas extensões ligadas', async () => {
      const invoices = await invoicesOf(fieldInputs);

      for (const zip of [invoices.create?.fields[0], invoices.edit?.fields[0]]) {
        expect(zip).toMatchObject({ key: 'zip', mask: { templates: ['#####-###'], inputMode: 'numeric' } });
        expect(zip?.lookup?.binding).toEqual(ZIP_LOOKUP);
        expect(zip?.lookup?.provider).toMatchObject({ key: 'com.acme/zip-lookup', errorMessage: '@COM.ACME/ZIP.FAILED' });
      }
      expect(invoices.create?.fields[1]).toEqual({ key: 'street', label: 'STREET', type: 'text', required: false });
    });

    it('o campo só exibido não leva nada disso: quem só lê não digita', async () => {
      const invoices = await invoicesOf(fieldInputs);

      expect(invoices.fields.find((field) => field.key === 'zip')).toEqual({ key: 'zip', label: 'ZIP', type: 'masked' });
    });

    it('sem a extensão que declara, o campo sai como sempre saiu', async () => {
      const invoices = await invoicesOf();

      expect(invoices.create?.fields[0]).toEqual({ key: 'zip', label: 'ZIP', type: 'masked', required: false });
    });
  });

  it('quem não é convidado não recebe nada', async () => {
    const fake = makeFakePortalRepository(CITY_SCREENS);
    await expect(makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'intruso', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
    })).rejects.toThrow('@core.tenant/portal.not-invited');
  });
});

describe('o convidado cria um registro', () => {
  const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices'
    ? { ...screen, portal: { ...screen.portal!, create: { fields: ['number', 'amount'] } } }
    : screen));

  const setup = () => {
    const fake = makeFakePortalRepository(screens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    const written: Array<{ collection: string; data: Record<string, unknown>; userId: string }> = [];
    const write = vi.fn(async (input: { collection: string; data: Record<string, unknown>; userId: string }) => {
      written.push(input);
      return { ok: true as const, id: 'new-1' };
    });
    return { fake, written, submit: makeSubmitPortalRecordUseCase(fake.repo, write) };
  };

  it('grava só os campos preenchíveis, com o vínculo carimbado pelo servidor', async () => {
    const { submit, written } = setup();
    const result = await submit.execute({
      tenantId: TENANT, userId: 'ana', collection: 'invoices', linkRecordId: 'acme',
      data: { number: 'NF-9', amount: 50, auditNote: 'forjado', companyId: 'globex' },
    });
    expect(result).toEqual({ id: 'new-1' });
    expect(written[0]).toEqual({ tenantId: TENANT, collection: 'invoices', userId: 'ana', data: { number: 'NF-9', amount: 50, companyId: 'acme' } });
  });

  it('recusa vincular a uma empresa que não é do convidado', async () => {
    const { submit, written } = setup();
    await expect(submit.execute({ tenantId: TENANT, userId: 'ana', collection: 'invoices', linkRecordId: 'globex', data: { number: 'X' } }))
      .rejects.toThrow('@core.tenant/portal.create.denied');
    expect(written).toEqual([]);
  });

  it('recusa quem não é convidado, e a tela que não aceita criação', async () => {
    const { submit } = setup();
    await expect(submit.execute({ tenantId: TENANT, userId: 'intruso', collection: 'invoices', linkRecordId: 'acme', data: {} }))
      .rejects.toThrow('@core.tenant/portal.create.denied');
    await expect(submit.execute({ tenantId: TENANT, userId: 'ana', collection: 'companies', linkRecordId: 'acme', data: {} }))
      .rejects.toThrow('@core.tenant/portal.create.denied');
  });

  it('pelo pai, só vincula a uma projeção em que o convidado está', async () => {
    const childScreens = screens.map((screen) => (screen.id === 'invoiceItems'
      ? { ...screen, portal: { ...screen.portal!, create: { fields: ['description'] } } }
      : screen));
    const fake = makeFakePortalRepository(childScreens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    fake.projections.set('invoices__nf1', {
      collection: 'invoices', recordId: 'nf1', screenId: 'invoices', subjectKeys: ['companies/acme'],
      audience: ['ana'], title: '', data: {}, labels: {}, parentKeys: ['companies/acme'], parentKey: 'companies/acme', editable: false, portalOwner: null,
    });
    const write = vi.fn(async () => ({ ok: true as const, id: 'it-1' }));
    const submit = makeSubmitPortalRecordUseCase(fake.repo, write);

    await submit.execute({ tenantId: TENANT, userId: 'ana', collection: 'invoiceItems', linkRecordId: 'nf1', data: { description: 'Serviço' } });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ data: { description: 'Serviço', invoiceId: 'nf1' } }));
    await expect(submit.execute({ tenantId: TENANT, userId: 'ana', collection: 'invoiceItems', linkRecordId: 'nf2', data: {} }))
      .rejects.toThrow('@core.tenant/portal.create.denied');
  });

  it('o vínculo pela coleção chega à tela do portal, mesmo com a âncora sem portal listada antes', async () => {
    const extensionScreens = EXTENSION_CITY_SCREENS.map((screen) => (screen.id === 'city_invoices'
      ? { ...screen, portal: { ...screen.portal!, create: { fields: ['number'] } } }
      : screen));
    const fake = makeFakePortalRepository(extensionScreens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    const write = vi.fn(async () => ({ ok: true as const, id: 'nf-9' }));

    await makeSubmitPortalRecordUseCase(fake.repo, write).execute({
      tenantId: TENANT, userId: 'ana', collection: 'invoices', linkRecordId: 'acme', data: { number: 'NF-9' },
    });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ data: { number: 'NF-9', companyId: 'acme' } }));
  });

  it('a recusa da validação sobe com os parâmetros, para ser traduzida', async () => {
    const fake = makeFakePortalRepository(screens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    const write = vi.fn(async () => ({ ok: false as const, error: '@core.automation/mutation.upsert.invalid', errorParams: { detail: 'number' } }));
    await expect(makeSubmitPortalRecordUseCase(fake.repo, write).execute({
      tenantId: TENANT, userId: 'ana', collection: 'invoices', linkRecordId: 'acme', data: {},
    })).rejects.toMatchObject({ name: 'PortalSubmissionInvalid', params: { detail: 'number' } });
  });
});

describe('a segunda referência do formulário do portal (EV-37)', () => {
  const REQUESTS: PortalScreen = {
    id: 'requests',
    collection: 'requests',
    titleFieldKey: 'subject',
    titleSingular: 'Request',
    titlePlural: 'Requests',
    icon: 'mail',
    fields: [
      { key: 'subject', label: 'Subject', type: 'text' },
      { key: 'companyId', label: 'Company', type: 'reference', refEntity: 'companies' },
      { key: 'invoiceId', label: 'Invoice', type: 'reference', refEntity: 'invoices' },
      { key: 'relatedIds', label: 'Related', type: 'reference', refEntity: 'invoices', multi: true },
      { key: 'inspectionId', label: 'Inspection', type: 'reference', refEntity: 'inspections' },
    ],
    portal: {
      subject: { field: 'companyId' },
      fields: ['subject', 'invoiceId'],
      create: { fields: ['subject', 'invoiceId', 'relatedIds', 'inspectionId'] },
      edit: { fields: ['subject', 'invoiceId'] },
    },
  };
  const projectionOf = (recordId: string, company: string, audience: string[]) => ({
    collection: 'invoices', recordId, screenId: 'invoices', subjectKeys: [`companies/${company}`], audience,
    title: recordId, data: {}, labels: {}, parentKeys: [`companies/${company}`], parentKey: `companies/${company}`,
    editable: false, portalOwner: null,
  });

  const setup = () => {
    const fake = makeFakePortalRepository([...CITY_SCREENS, REQUESTS]);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    fake.users.set('bia', { userId: 'bia', email: 'bia@globex.com', displayName: 'Bia', subjectKeys: ['companies/globex'] });
    fake.projections.set('invoices__nf1', projectionOf('nf1', 'acme', ['ana']));
    fake.projections.set('invoices__nf2', projectionOf('nf2', 'acme', ['ana']));
    fake.projections.set('invoices__nf9', projectionOf('nf9', 'globex', ['bia']));
    const write = vi.fn(async (input: { data: Record<string, unknown>; recordId?: string }) => ({ ok: true as const, id: input.recordId ?? 'rq-1' }));
    return { fake, write, submit: makeSubmitPortalRecordUseCase(fake.repo, write), update: makeUpdatePortalRecordUseCase(fake.repo, write) };
  };
  const create = (data: Record<string, unknown>) =>
    ({ tenantId: TENANT, userId: 'ana', collection: 'requests', linkRecordId: 'acme', data });

  it('o convidado cria ligado a dois registros dele: o vínculo e a nota que ele escolheu', async () => {
    const { submit, write } = setup();
    await submit.execute(create({ subject: 'Dúvida', invoiceId: 'nf1', relatedIds: ['nf1', 'nf2'] }));
    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      data: { subject: 'Dúvida', invoiceId: 'nf1', relatedIds: ['nf1', 'nf2'], companyId: 'acme' },
    }));
  });

  it('a nota de outro convidado é recusada com a frase do vínculo, e nada é gravado', async () => {
    const { submit, write } = setup();
    await expect(submit.execute(create({ subject: 'X', invoiceId: 'nf9' }))).rejects.toThrow('@core.tenant/portal.create.denied');
    await expect(submit.execute(create({ subject: 'X', relatedIds: ['nf1', 'nf9'] }))).rejects.toThrow('@core.tenant/portal.create.denied');
    await expect(submit.execute(create({ subject: 'X', invoiceId: 'nao-existe' }))).rejects.toThrow('@core.tenant/portal.create.denied');
    await expect(submit.execute(create({ subject: 'X', invoiceId: { id: 'nf1' } }))).rejects.toThrow('@core.tenant/portal.create.denied');
    expect(write).not.toHaveBeenCalled();
  });

  it('a revogação vale no instante: o audience ainda lista, o convite não', async () => {
    const { submit, fake, write } = setup();
    fake.projections.set('invoices__nf9', projectionOf('nf9', 'globex', ['ana', 'bia']));
    await expect(submit.execute(create({ subject: 'X', invoiceId: 'nf9' }))).rejects.toThrow('@core.tenant/portal.create.denied');
    expect(write).not.toHaveBeenCalled();
  });

  it('sem a segunda referência, e com a de tela fora do portal, tudo segue como antes', async () => {
    const { submit, write } = setup();
    await submit.execute(create({ subject: 'Só texto' }));
    await submit.execute(create({ subject: 'Fora', inspectionId: 'insp-1' }));
    expect(write.mock.calls.map(([input]) => input.data)).toEqual([
      { subject: 'Só texto', companyId: 'acme' },
      { subject: 'Fora', inspectionId: 'insp-1', companyId: 'acme' },
    ]);
  });

  it('na edição, trocar para uma nota de outro é recusado; manter a que o escritório pôs, não', async () => {
    const { update, fake, write } = setup();
    fake.records.set('requests/rq1', { subject: 'A', companyId: 'acme', invoiceId: 'office-set' });
    fake.projections.set('requests__rq1', {
      ...projectionOf('rq1', 'acme', ['ana']), collection: 'requests', screenId: 'requests', editable: true,
    });
    const edit = (data: Record<string, unknown>) => update.execute({ tenantId: TENANT, userId: 'ana', collection: 'requests', recordId: 'rq1', data });

    await edit({ subject: 'B', invoiceId: 'office-set' });
    await edit({ subject: 'C', invoiceId: 'nf2' });
    await edit({ subject: 'D', invoiceId: null });
    await expect(edit({ subject: 'E', invoiceId: 'nf9' })).rejects.toThrow('@core.tenant/portal.edit.denied');
    expect(write.mock.calls.map(([input]) => input.data)).toEqual([
      { subject: 'B', invoiceId: 'office-set' },
      { subject: 'C', invoiceId: 'nf2' },
      { subject: 'D', invoiceId: null },
    ]);
  });

  it('o contexto diz de onde escolher só na referência a tela do portal', async () => {
    const { fake } = setup();
    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
    });
    const requests = context.screens.find((screen) => screen.id === 'requests')!;
    expect(Object.fromEntries(requests.create!.fields.map((field) => [field.key, field.reference ?? null]))).toEqual({
      subject: null,
      invoiceId: { collection: 'invoices', multi: false },
      relatedIds: { collection: 'invoices', multi: true },
      inspectionId: null,
    });
    expect(requests.edit!.fields.find((field) => field.key === 'invoiceId')?.reference).toEqual({ collection: 'invoices', multi: false });
  });

  it('o filtro de opções só vai ao formulário que consegue respondê-lo', async () => {
    const byRelated = { where: [{ path: 'number', op: 'eq', value: { field: 'relatedIds' } }] };
    const hidden = { where: [{ path: 'auditNote', op: 'eq', value: { field: 'subject' } }] };
    const screen: PortalScreen = {
      ...REQUESTS,
      fields: REQUESTS.fields.map((field) => (field.key === 'invoiceId'
        ? { ...field, optionsFilter: byRelated }
        : field.key === 'relatedIds' ? { ...field, optionsFilter: hidden } : field)),
    };
    const fake = makeFakePortalRepository([...CITY_SCREENS, screen]);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    const context = await makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
    });
    const requests = context.screens.find((one) => one.id === 'requests')!;
    const filterOf = (fields: Array<{ key: string; optionsFilter?: unknown }>, key: string) =>
      fields.find((field) => field.key === key)?.optionsFilter;
    // Na criação o campo comparado está no formulário; na edição, não.
    expect(filterOf(requests.create!.fields, 'invoiceId')).toEqual(byRelated);
    expect(filterOf(requests.edit!.fields, 'invoiceId')).toBeUndefined();
    // Ler da nota um campo que o convidado não vê seria vazá-lo: o filtro não vai.
    expect(filterOf(requests.create!.fields, 'relatedIds')).toBeUndefined();
  });
});

describe('o convidado anexa um documento', () => {
  const TYPES = [{ key: 'Recibo', label: 'Recibo' }, { key: 'Nota', label: 'Nota' }];

  const setup = (uploads: { types: string[] } | null = { types: ['Nota'] }, documents = true) => {
    const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices'
      ? { ...screen, portal: { ...screen.portal!, documents, uploads } }
      : screen));
    const fake = makeFakePortalRepository(screens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    fake.projections.set('invoices__nf1', {
      collection: 'invoices', recordId: 'nf1', screenId: 'invoices', subjectKeys: ['companies/acme'],
      audience: ['ana'], title: '', data: {}, labels: {}, parentKeys: ['companies/acme'], parentKey: 'companies/acme', editable: false, portalOwner: null,
    });
    fake.staged.set('ana/up1', { data: Buffer.from('pdf'), contentType: 'application/pdf' });
    const attach = vi.fn(async () => ({ id: 'doc-1' }));
    const useCase = makeAttachPortalDocumentUseCase(fake.repo, { documentTypes: async () => TYPES, attach });
    const input = { tenantId: TENANT, userId: 'ana', userName: 'Ana', collection: 'invoices', recordId: 'nf1', uploadId: 'up1', name: 'nota.pdf', type: 'Nota' };
    return { fake, attach, useCase, input };
  };

  it('anexa com um tipo permitido, e limpa a espera', async () => {
    const { useCase, input, attach, fake } = setup();
    expect(await useCase.execute(input)).toEqual({ id: 'doc-1' });
    expect(attach).toHaveBeenCalledWith(expect.objectContaining({ type: 'Nota', contentType: 'application/pdf', userId: 'ana' }));
    expect(fake.staged.size).toBe(0);
  });

  it('o tipo é escolhido entre os da tela — nunca um novo, nem um que a tela não oferece', async () => {
    const { useCase, input, attach } = setup();
    await expect(useCase.execute({ ...input, type: 'Inventado' })).rejects.toThrow('@core.tenant/portal.upload.type-invalid');
    await expect(useCase.execute({ ...input, type: 'Recibo' })).rejects.toThrow('@core.tenant/portal.upload.type-invalid');
    expect(attach).not.toHaveBeenCalled();
  });

  it('ver documentos não dá o direito de anexar', async () => {
    const { useCase, input } = setup(null);
    await expect(useCase.execute(input)).rejects.toThrow('@core.tenant/portal.upload.denied');
  });

  it('o registro de outra pessoa é recusado', async () => {
    const { useCase, input, fake } = setup();
    fake.users.set('bia', { userId: 'bia', email: 'bia@globex.com', displayName: 'Bia', subjectKeys: ['companies/globex'] });
    fake.staged.set('bia/up1', { data: Buffer.from('x'), contentType: 'application/pdf' });
    await expect(useCase.execute({ ...input, userId: 'bia' })).rejects.toThrow('@core.tenant/portal.upload.denied');
  });

  it('sem o arquivo na espera, recusa — e grande demais, recusa e limpa', async () => {
    const { useCase, input, fake } = setup();
    await expect(useCase.execute({ ...input, uploadId: 'nada' })).rejects.toThrow('@core.tenant/portal.upload.missing');
    fake.staged.set('ana/big', { data: Buffer.alloc(21 * 1024 * 1024), contentType: 'application/pdf' });
    await expect(useCase.execute({ ...input, uploadId: 'big' })).rejects.toThrow('@core.tenant/portal.upload.too-large');
    expect(fake.staged.has('ana/big')).toBe(false);
  });
});

describe('o convidado altera um registro', () => {
  const setup = (
    edit: { fields: string[]; when?: string; onlyOwn?: boolean } | null,
    record: Record<string, unknown> = {},
    visibleWhen?: string,
  ) => {
    const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices'
      ? { ...screen, portal: { ...screen.portal!, ...(edit ? { edit } : {}), ...(visibleWhen ? { visibleWhen } : {}) } }
      : screen));
    const fake = makeFakePortalRepository(screens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    fake.users.set('bia', { userId: 'bia', email: 'bia@acme.com', displayName: 'Bia', subjectKeys: ['companies/acme'] });
    fake.records.set('invoices/nf1', { number: '1', amount: 10, auditNote: 'x', companyId: 'acme', status: 'draft', ...record });
    fake.projections.set('invoices__nf1', {
      collection: 'invoices', recordId: 'nf1', screenId: 'invoices', subjectKeys: ['companies/acme'],
      audience: ['ana', 'bia'], title: '', data: {}, labels: {}, parentKeys: ['companies/acme'], parentKey: 'companies/acme', editable: true, portalOwner: null,
    });
    const write = vi.fn(async () => ({ ok: true as const, id: 'nf1' }));
    const useCase = makeUpdatePortalRecordUseCase(fake.repo, write);
    const input = { tenantId: TENANT, userId: 'ana', collection: 'invoices', recordId: 'nf1', data: {} as Record<string, unknown> };
    return { fake, write, useCase, input };
  };

  it('grava só os campos editáveis — o vínculo e o que não está exposto são descartados', async () => {
    const { useCase, input, write } = setup({ fields: ['amount'] });
    await useCase.execute({ ...input, data: { amount: 20, companyId: 'globex', auditNote: 'hack' } });
    expect(write).toHaveBeenCalledWith(expect.objectContaining({ recordId: 'nf1', data: { amount: 20 } }));
  });

  it('a tela sem edição declarada recusa', async () => {
    const { useCase, input, write } = setup(null);
    await expect(useCase.execute({ ...input, data: { amount: 20 } })).rejects.toThrow('@core.tenant/portal.edit.denied');
    expect(write).not.toHaveBeenCalled();
  });

  it('a condição vale sobre o registro INTEIRO de agora, e a inválida fecha', async () => {
    const open = setup({ fields: ['amount'], when: 'status == "draft"' });
    await open.useCase.execute({ ...open.input, data: { amount: 20 } });
    expect(open.write).toHaveBeenCalled();

    const closed = setup({ fields: ['amount'], when: 'status == "draft"' }, { status: 'filed' });
    await expect(closed.useCase.execute({ ...closed.input, data: { amount: 20 } })).rejects.toThrow('@core.tenant/portal.edit.denied');

    const broken = setup({ fields: ['amount'], when: 'status ==' });
    await expect(broken.useCase.execute({ ...broken.input, data: { amount: 20 } })).rejects.toThrow('@core.tenant/portal.edit.denied');
  });

  it('o registro que deixou de passar no visibleWhen é recusado, mesmo com a projeção ainda de pé', async () => {
    const visible = setup({ fields: ['amount'] }, { kind: 'revenue' }, 'kind == "revenue"');
    await visible.useCase.execute({ ...visible.input, data: { amount: 20 } });
    expect(visible.write).toHaveBeenCalled();

    const hidden = setup({ fields: ['amount'] }, { kind: 'expense' }, 'kind == "revenue"');
    await expect(hidden.useCase.execute({ ...hidden.input, data: { amount: 20 } })).rejects.toThrow('@core.tenant/portal.edit.denied');
    expect(hidden.write).not.toHaveBeenCalled();
  });

  it('com onlyOwn, só quem criou o registro pelo portal altera', async () => {
    const { useCase, input, write } = setup({ fields: ['amount'], onlyOwn: true }, { createdBy: 'ana', createdVia: 'portal' });
    await useCase.execute({ ...input, data: { amount: 20 } });
    expect(write).toHaveBeenCalledTimes(1);
    await expect(useCase.execute({ ...input, userId: 'bia', data: { amount: 30 } })).rejects.toThrow('@core.tenant/portal.edit.denied');

    const office = setup({ fields: ['amount'], onlyOwn: true }, { createdBy: 'ana', createdVia: 'ui' });
    await expect(office.useCase.execute({ ...office.input, data: { amount: 20 } })).rejects.toThrow('@core.tenant/portal.edit.denied');
  });

  it('quem não vê o registro é recusado', async () => {
    const { useCase, input, fake } = setup({ fields: ['amount'] });
    fake.users.set('caio', { userId: 'caio', email: 'caio@globex.com', displayName: 'Caio', subjectKeys: ['companies/globex'] });
    await expect(useCase.execute({ ...input, userId: 'caio', data: { amount: 1 } })).rejects.toThrow('@core.tenant/portal.edit.denied');
  });

  it('a recusa da validação sobe com os parâmetros, para ser traduzida', async () => {
    const { useCase, input, write } = setup({ fields: ['amount'] });
    write.mockResolvedValueOnce({ ok: false as const, error: '@core.automation/mutation.upsert.invalid', errorParams: { detail: 'amount' } } as never);
    await expect(useCase.execute({ ...input, data: { amount: -1 } }))
      .rejects.toMatchObject({ name: 'PortalSubmissionInvalid', params: { detail: 'amount' } });
  });
});

describe('o convite vale no instante, não quando o audience for refeito', () => {
  it('sujeito revogado: o audience ainda o lista, e mesmo assim tudo é recusado', async () => {
    const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices'
      ? { ...screen, portal: { ...screen.portal!, documents: true, uploads: { types: [] }, edit: { fields: ['amount'] } } }
      : screen));
    const fake = makeFakePortalRepository(screens);
    // Ana perdeu a Acme e ficou só com a Globex; o gatilho ainda não refez o audience da nota.
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/globex'] });
    fake.records.set('invoices/nf1', { number: '1', amount: 1, companyId: 'acme' });
    fake.projections.set('invoices__nf1', {
      collection: 'invoices', recordId: 'nf1', screenId: 'invoices', subjectKeys: ['companies/acme'],
      audience: ['ana'], title: '', data: {}, labels: {}, parentKeys: ['companies/acme'], parentKey: 'companies/acme', editable: true, portalOwner: null,
    });
    fake.documents.set('invoices/nf1/d1', { name: 'x.pdf', portalShared: true, url: 'https://x' });
    fake.staged.set('ana/up1', { data: Buffer.from('pdf'), contentType: 'application/pdf' });
    const write = vi.fn(async () => ({ ok: true as const, id: 'nf1' }));
    const attach = vi.fn(async () => ({ id: 'doc' }));

    await expect(makeUpdatePortalRecordUseCase(fake.repo, write).execute({
      tenantId: TENANT, userId: 'ana', collection: 'invoices', recordId: 'nf1', data: { amount: 2 },
    })).rejects.toThrow('@core.tenant/portal.edit.denied');
    await expect(makeGetPortalDocumentUrlUseCase(fake.repo, makeFakeRecordDocumentLinks(fake.documents, TENANT).links).execute({
      tenantId: TENANT, userId: 'ana', projectionId: 'invoices__nf1', documentId: 'd1',
    })).rejects.toThrow('@core.tenant/portal.document.unavailable');
    await expect(makeAttachPortalDocumentUseCase(fake.repo, { documentTypes: async () => [{ key: 'Nota', label: 'Nota' }], attach }).execute({
      tenantId: TENANT, userId: 'ana', userName: 'Ana', collection: 'invoices', recordId: 'nf1', uploadId: 'up1', name: 'a.pdf', type: 'Nota',
    })).rejects.toThrow('@core.tenant/portal.upload.denied');
    expect(write).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
    // A recusa também limpa a espera — o arquivo não fica ocupando o escritório.
    expect(fake.staged.size).toBe(0);
  });
});


describe('o convite por identidade — `requiredClaim`', () => {
  const PROVIDER = {
    id: 'citizen', label: 'Citizen ID', issuer: 'https://id.example.test', clientId: 'c', scopes: [], claims: ['nationalId'],
  };
  const setup = (options: { emailLink?: boolean } = {}) => {
    const fake = makeFakePortalRepository(withInvites(CITY_SCREENS));
    fake.records.set('companies/acme', { name: 'Acme' });
    const { accounts } = accountsWith();
    const access = accessDeps(fake, accounts);
    access.identity.configs.set(TENANT, { settings: { emailLink: options.emailLink ?? true, providers: [PROVIDER] }, secrets: {} });
    return { fake, accounts, ...access, invite: makeInvitePortalUserUseCase(access.deps), revoke: makeRevokePortalUserUseCase(access.deps) };
  };
  const base = { tenantId: TENANT, tenantName: 'Salvador', email: 'Bia@Acme.com', subjectKey: 'companies/acme', actor: FISCAL };
  const claim = { name: 'nationalId', value: '123.456.789-00', normalize: 'digits' };

  it('não abre conta pelo e-mail nem grava a marca: só quem provar a claim o aceita', async () => {
    const { invite, fake, accounts, identity, audited } = setup();

    const result = await invite.execute({ ...base, requiredClaim: claim });

    expect(result).toEqual({ userId: '', created: false, granted: true, inviteId: 'inv-1' });
    expect(accounts.createAccount).not.toHaveBeenCalled();
    expect(accounts.findUserIdByEmail).not.toHaveBeenCalled();
    expect(fake.invites).toEqual([]);
    expect(fake.users.size).toBe(0);
    expect(identity.invites.get('inv-1')).toMatchObject({
      email: 'bia@acme.com', claim: { name: 'nationalId', value: '12345678900', normalize: 'digits' }, subjectKeys: ['companies/acme'],
    });
    expect(audited).toEqual([expect.objectContaining({ change: 'granted', claimName: 'nationalId' })]);
    expect(JSON.stringify(audited)).not.toContain('12345678900');
  });

  it('recusa a claim mal formada e a que nenhum provedor do escritório atesta', async () => {
    const { invite } = setup();
    await expect(invite.execute({ ...base, requiredClaim: { name: 'nationalId', value: '---', normalize: 'digits' } }))
      .rejects.toThrow('@core.tenant/portal.claim.value-missing');
    await expect(invite.execute({ ...base, requiredClaim: { name: 'nationalId', value: '1', normalize: 'rot13' } }))
      .rejects.toThrow('@core.tenant/portal.claim.normalize-invalid');
    await expect(invite.execute({ ...base, requiredClaim: { name: 'taxId', value: '1' } }))
      .rejects.toThrow('@core.tenant/portal.claim.unattested');
  });

  it('o escritório que desligou o link de e-mail recusa o convite sem claim — pela tela e pela automação', async () => {
    const { invite, accounts } = setup({ emailLink: false });
    await expect(invite.execute(base)).rejects.toThrow('@core.tenant/portal.invite.identity-required');
    await expect(invite.execute({ ...base, origin: 'automation' })).rejects.toThrow('@core.tenant/portal.invite.identity-required');
    expect(accounts.createAccount).not.toHaveBeenCalled();
    expect((await invite.execute({ ...base, requiredClaim: claim })).granted).toBe(true);
  });

  it('pela automação, é idempotente pela claim: rodar de novo não grava nem conta no limite', async () => {
    const { invite, quotaUsed, audited } = setup();
    await invite.execute({ ...base, origin: 'automation', requiredClaim: claim });
    const again = await invite.execute({ ...base, origin: 'automation', requiredClaim: { ...claim, value: '12345678900' } });
    expect(again).toEqual({ userId: '', created: false, granted: false, inviteId: 'inv-1' });
    expect(quotaUsed()).toBe(1);
    expect(audited).toHaveLength(1);
  });

  it('revogar a conta que aceitou mexe no CONVITE — senão o próximo login devolveria o acesso', async () => {
    const { invite, revoke, identity, fake } = setup();
    await invite.execute({ ...base, requiredClaim: claim });
    await identity.identity.bind(TENANT, {
      userId: 'portal-id-x', tenantName: 'Salvador', email: 'bia@acme.com', displayName: 'Bia', invitedBy: 'fiscal',
      subject: 'person-1', verified: { provider: 'citizen', claim: { name: 'nationalId', value: '12345678900' }, level: null }, proofKeys: [],
    }, [identity.invites.get('inv-1')!]);
    expect(fake.users.get('portal-id-x')?.subjectKeys).toEqual(['companies/acme']);

    const result = await revoke.execute({ tenantId: TENANT, guest: { userId: 'portal-id-x' }, subjectKey: 'companies/acme', actor: FISCAL });

    expect(result.revoked).toBe(true);
    expect(identity.invites.has('inv-1')).toBe(false);
    expect(fake.users.has('portal-id-x')).toBe(false);
  });

  it('a automação revoga pelo e-mail de contato o convite que ninguém aceitou ainda', async () => {
    const { invite, revoke, identity } = setup();
    await invite.execute({ ...base, requiredClaim: claim });
    const result = await revoke.execute({
      tenantId: TENANT, guest: { email: 'bia@acme.com' }, subjectKey: 'companies/acme', actor: FISCAL, origin: 'automation',
    });
    expect(result).toEqual({ userId: null, revoked: true });
    expect(identity.invites.size).toBe(0);
  });
});

describe('o convidado suspenso — o escritório desligou o método por que ele entra', () => {
  it('o convite continua, e nada abre: contexto, criação e documento recusados', async () => {
    const screens = CITY_SCREENS.map((screen) => (screen.id === 'invoices'
      ? { ...screen, portal: { ...screen.portal!, documents: true, create: { fields: ['number'] } } }
      : screen));
    const fake = makeFakePortalRepository(screens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'], suspended: true });
    fake.projections.set('invoices__nf1', {
      collection: 'invoices', recordId: 'nf1', screenId: 'invoices', subjectKeys: ['companies/acme'],
      audience: ['ana'], title: '', data: {}, labels: {}, parentKeys: ['companies/acme'], parentKey: 'companies/acme', editable: true, portalOwner: null,
    });
    fake.documents.set('invoices/nf1/d1', { name: 'x.pdf', portalShared: true, url: 'https://x' });
    const write = vi.fn(async () => ({ ok: true as const, id: 'new' }));

    await expect(makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId: 'ana', tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
    })).rejects.toThrow('@core.tenant/portal.signin.identity-required');
    await expect(makeSubmitPortalRecordUseCase(fake.repo, write).execute({
      tenantId: TENANT, userId: 'ana', collection: 'invoices', linkRecordId: 'acme', data: { number: '2' },
    })).rejects.toThrow('@core.tenant/portal.create.denied');
    await expect(makeGetPortalDocumentUrlUseCase(fake.repo, makeFakeRecordDocumentLinks(fake.documents, TENANT).links).execute({
      tenantId: TENANT, userId: 'ana', projectionId: 'invoices__nf1', documentId: 'd1',
    })).rejects.toThrow('@core.tenant/portal.document.unavailable');
    expect(write).not.toHaveBeenCalled();
  });
});

describe('registro público — de todo convidado, sem dono entre eles (EV-43)', () => {
  const guestsOfTwoCompanies = (screens: PortalScreen[]) => {
    const fake = makeFakePortalRepository(screens);
    fake.users.set('ana', { userId: 'ana', email: 'ana@acme.com', displayName: 'Ana', subjectKeys: ['companies/acme'] });
    fake.users.set('bia', { userId: 'bia', email: 'bia@globex.com', displayName: 'Bia', subjectKeys: ['companies/globex'] });
    return fake;
  };
  const contextOf = (fake: ReturnType<typeof makeFakePortalRepository>, userId: string) =>
    makeGetPortalContextUseCase(fake.repo).execute({
      tenantId: TENANT, userId, tenant: { name: 'Salvador', logoURL: null }, locale: 'pt-BR', resolve: (value) => value,
    });

  it('dois convidados de sujeitos diferentes recebem a mesma tela pública, só de leitura e no menu', async () => {
    const fake = guestsOfTwoCompanies(PUBLIC_CITY_SCREENS);
    for (const userId of ['ana', 'bia']) {
      const context = await contextOf(fake, userId);
      const outages = context.screens.find((screen) => screen.collection === 'outages');
      expect(outages).toMatchObject({ public: true, parent: null, create: null, edit: null, uploads: null, documents: false, actions: false, trackViews: false });
      expect(context.home.menu.map((entry) => entry.collection)).toContain('outages');
      expect(context.screens.find((screen) => screen.collection === 'invoices')).not.toHaveProperty('public');
    }
  });

  it('a tela que aponta para a pública não é filha dela, nem cria dentro dela', async () => {
    const screens = PUBLIC_CITY_SCREENS.map((screen) => (screen.id === 'outageNotes'
      ? { ...screen, portal: { ...screen.portal!, create: { fields: ['text'] } } }
      : screen));
    const context = await contextOf(guestsOfTwoCompanies(screens), 'ana');
    expect(context.screens.find((screen) => screen.collection === 'outageNotes')).toMatchObject({ parent: null, create: null });
  });

  it('nenhum gesto de dono passa — nem se a declaração escapasse com edição, anexo e documentos', async () => {
    const leaked = PUBLIC_CITY_SCREENS.map((screen) => (screen.id === 'outages'
      ? { ...screen, portal: { ...screen.portal!, documents: true, uploads: { types: [] }, edit: { fields: ['description'] } } }
      : screen));
    const fake = guestsOfTwoCompanies(leaked);
    fake.records.set('outages/o1', { description: 'Manutenção', kind: 'outage' });
    await makeProjectPortalRecordUseCase(fake.repo).execute({
      tenantId: TENANT, collection: 'outages', recordId: 'o1', data: fake.records.get('outages/o1')!,
    });
    fake.documents.set('outages/o1/d1', { name: 'x.pdf', portalShared: true, url: 'https://x' });
    fake.staged.set('ana/up1', { data: Buffer.from('pdf'), contentType: 'application/pdf' });
    const write = vi.fn(async () => ({ ok: true as const, id: 'o1' }));
    const attach = vi.fn(async () => ({ id: 'doc' }));

    await expect(makeUpdatePortalRecordUseCase(fake.repo, write).execute({
      tenantId: TENANT, userId: 'ana', collection: 'outages', recordId: 'o1', data: { description: 'Outra' },
    })).rejects.toThrow('@core.tenant/portal.edit.denied');
    await expect(makeGetPortalDocumentUrlUseCase(fake.repo, makeFakeRecordDocumentLinks(fake.documents, TENANT).links).execute({
      tenantId: TENANT, userId: 'ana', projectionId: 'outages__o1', documentId: 'd1',
    })).rejects.toThrow('@core.tenant/portal.document.unavailable');
    await expect(makeAttachPortalDocumentUseCase(fake.repo, { documentTypes: async () => [{ key: 'Nota', label: 'Nota' }], attach }).execute({
      tenantId: TENANT, userId: 'ana', userName: 'Ana', collection: 'outages', recordId: 'o1', uploadId: 'up1', name: 'a.pdf', type: 'Nota',
    })).rejects.toThrow('@core.tenant/portal.upload.denied');
    expect(write).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
  });
});

import type {
  IEmailTransport,
  INotificationAppearance,
  INotificationEmailConfigRepository,
  INotificationTextCatalog,
} from '../../domain/repositories/INotificationDelivery';
import type { PortalUserRecord } from '../../domain/repositories/IPortalRepository';
import { fillNotificationTemplate } from '../../domain/schema/notificationTemplate';
import { renderNotificationEmail } from '../../domain/services/notificationEmail';

interface CodeMailerDeps {
  credentials: INotificationEmailConfigRepository;
  transport: IEmailTransport;
  appearance: INotificationAppearance;
  catalog: INotificationTextCatalog;
  officeLocale: (tenantId: string) => Promise<string>;
  tenantName: (tenantId: string) => Promise<string>;
}

/**
 * O e-mail com o código. Não passa pelo despacho de avisos de propósito: lá o texto é guardado na caixa de avisos e
 * na Auditoria, e a pessoa pode ter silenciado o canal — e isto é a resposta a um pedido feito agora.
 */
export const conversationCodeMailer = (deps: CodeMailerDeps) =>
  async (tenantId: string, guest: PortalUserRecord, code: string, contactPhone: string): Promise<void> => {
    const credential = await deps.credentials.get(tenantId);
    if (!credential) throw new Error('no email credential');
    const [tenant, look, resolve] = await Promise.all([
      deps.tenantName(tenantId),
      deps.appearance.get(tenantId),
      deps.officeLocale(tenantId).then((locale) => deps.catalog.resolverFor(tenantId, guest.locale ?? locale)),
    ]);
    const session = deps.transport.open(credential);
    try {
      await session.send(renderNotificationEmail({
        to: guest.email,
        title: resolve('@core.conversations/identity.email.subject', { tenant }),
        message: resolve('@core.conversations/identity.email.body', { code, tenant, phone: contactPhone }),
        linkUrl: '',
        linkLabel: '',
        footer: look.layout.footer
          ? fillNotificationTemplate(look.layout.footer, { tenant })
          : resolve('@core.automation/notifications.email.footer', { tenant }),
        tenantName: tenant,
        logoURL: look.logoURL,
        layout: look.layout,
      }));
    } finally {
      session.close();
    }
  };

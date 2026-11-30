import type { PortalActivityNotifier } from '../../domain/usecases/PortalAccessUseCases';
import { collectionPermissionId } from '../../domain/schema/access/permission';
import { PERMISSION_PORTAL_ACTIVITY } from '../../domain/schema/access/kernelPermissions';
import { officeRecordTitle } from '../../domain/schema/portal';
import { getDI } from '../di/container';

/** O tipo do aviso, declarado pelo dono do ponto (`core.automation`) em `notification.category`. */
export const PORTAL_ACTIVITY_CATEGORY = 'core.automation/portal-activity';

/**
 * O escritório fica sabendo do que o convidado fez — pela MESMA porta das automações.
 *
 * Recebe quem pode alterar a coleção E responde pelo portal (`portal.activity`): numa prefeitura,
 * muitos mexem nos dados de uma empresa, e poucos são os responsáveis técnicos. Cada pessoa escolhe,
 * na página de Avisos, por quais canais recebe este tipo.
 *
 * O nome da tela vai como REFERÊNCIA, e quem entrega o aviso o traduz no idioma de cada destinatário.
 * Traduzi-lo aqui, no idioma gravado do escritório, dava inglês ao escritório que usa português pela
 * preferência de quem administra — sem padrão gravado — no meio de uma frase em português (#68).
 * Falhar aqui nunca desfaz o que o convidado fez.
 */
export const portalActivityNotifier: PortalActivityNotifier = async ({ tenantId, userId, kind, screen, recordId, dedupKey }) => {
  if (screen.portal?.notifyOffice === false) return;
  const di = getDI();
  const portal = di.getPortalRepository();
  const [guest, record, screens] = await Promise.all([
    portal.getPortalUser(tenantId, userId),
    portal.getRecord(tenantId, screen.collection, recordId),
    portal.getScreens(tenantId),
  ]);
  const title = record
    ? await officeRecordTitle(screens, screen, record, (collection, id) => portal.getRecord(tenantId, collection, id))
    : '';
  const params = {
    guest: guest?.displayName || guest?.email || '',
    screen: screen.titleSingular,
    record: title,
  };
  // Sem título, a frase não cita o registro: o id não diz nada a quem lê, e o aviso já abre o registro.
  await di.getDispatchNotificationUseCase().execute({
    tenantId,
    source: 'core.tenant/portal',
    title: `@core.records/portal.activity.${kind}.title${title ? '' : '.untitled'}`,
    message: `@core.records/portal.activity.${kind}.message`,
    params,
    link: '',
    target: { collection: screen.collection, recordId },
    category: PORTAL_ACTIVITY_CATEGORY,
    ...(dedupKey ? { dedupKey } : {}),
    channels: { audit: false, inApp: true, email: true, push: true },
    recipientIds: [],
    recipientPermissions: [collectionPermissionId(screen.collection, 'update'), PERMISSION_PORTAL_ACTIVITY],
  });
};

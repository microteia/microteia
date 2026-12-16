import { useEffect, useMemo, useState } from 'react';
import { useDI } from '../../infrastructure/di/useDI';
import { useAuth } from '../../stores/useAuth';
import { useTenant } from '../../stores/useTenant';
import { NOTIFICATION_UNREAD_CAP } from '../../domain/schema/notifications';
import { makeSubscribeToUnreadNotificationsUseCase } from '../../domain/usecases/notifications/SubscribeToUnreadNotificationsUseCase';

export interface UnreadNotifications {
  count: number;
  /** O número do selo, com o `+` de quando a contagem parou no teto. */
  label: string;
}

/** Os avisos não lidos da pessoa no escritório atual — o selo do sino e o da barra do celular. */
export const useUnreadNotifications = (): UnreadNotifications => {
  const { notificationInboxRepository } = useDI();
  const { user } = useAuth();
  const { currentTenant } = useTenant();
  const [count, setCount] = useState(0);
  const subscribe = useMemo(
    () => makeSubscribeToUnreadNotificationsUseCase(notificationInboxRepository),
    [notificationInboxRepository],
  );
  const userId = user?.id ?? '';
  const tenantId = currentTenant?.id ?? '';

  useEffect(() => {
    if (!userId || !tenantId) return;
    return subscribe.execute(tenantId, userId, NOTIFICATION_UNREAD_CAP, setCount);
  }, [subscribe, userId, tenantId]);

  return { count, label: count >= NOTIFICATION_UNREAD_CAP ? `${NOTIFICATION_UNREAD_CAP}+` : String(count) };
};

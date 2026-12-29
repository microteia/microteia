import { useEffect, useMemo, useState } from 'react';
import { useDI } from '../../../../infrastructure/di/useDI';
import type { ConversationMedia } from '../../../../domain/schema/conversation/conversation';
import { makeConversationInboxUseCase } from '../../../../domain/usecases/conversations/ConversationUseCases';
import { useT } from '../../../shared/i18n/useT';

export interface ConversationAttachmentViewModel {
  name: string;
  url: string | null;
  /** O que dizer no lugar do arquivo, enquanto ele não existe ou quando não vai existir. */
  notice: string | null;
  player: 'image' | 'audio' | 'video' | 'link';
}

/** O player sai do tipo CONFERIDO na gravação, e não do que o contato declarou. */
const playerOf = (contentType: string): ConversationAttachmentViewModel['player'] => {
  const [family] = contentType.split('/');
  return family === 'image' || family === 'audio' || family === 'video' ? family : 'link';
};

export const useConversationAttachmentViewModel = (media: ConversationMedia): ConversationAttachmentViewModel => {
  const { conversationService } = useDI();
  const t = useT('core.conversations');
  const uc = useMemo(() => makeConversationInboxUseCase(conversationService), [conversationService]);
  const path = media.state === 'stored' ? media.storagePath : null;
  const [loaded, setLoaded] = useState<{ path: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!path) return undefined;
    let cancelled = false;
    uc.mediaUrl(path)
      .then((url) => { if (!cancelled) setLoaded({ path, url }); })
      .catch(() => { if (!cancelled) setLoaded({ path, url: null }); });
    return () => { cancelled = true; };
  }, [uc, path]);

  const current = loaded && loaded.path === path ? loaded : null;
  return {
    name: media.name || t(`message.media.${media.kind}`),
    url: current?.url ?? null,
    notice: media.state !== 'stored' ? t(`message.media.${media.state}`) : current && !current.url ? t('message.media.unavailable') : null,
    player: playerOf(media.contentType),
  };
};

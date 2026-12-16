import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTenant } from '../../../../stores/useTenant';
import { useAuth } from '../../../../stores/useAuth';
import { useAuthorization } from '../../../../stores/useAuthorization';
import { usePublicExtensions } from '../../../../stores/usePublicExtensions';
import { useDI } from '../../../../infrastructure/di/useDI';
import { PERMISSION_EXTENSIONS_MANAGE } from '../../../../domain/schema/access';
import type { DefaultExtensionsOnboarding } from '../../../../domain/schema/plugin/defaultExtensions';
import {
  makeResumeDefaultExtensionsOnboardingUseCase,
  makeSubscribeDefaultExtensionsOnboardingUseCase,
} from '../../../../domain/usecases/plugins/DefaultExtensionsOnboardingUseCases';
import type { MarketplacePlugin } from '../../../../domain/entities/MarketplacePlugin';
import { resolveLabel } from '../../../../domain/schema/i18n/messageRef';
import { useProspectiveCatalog } from '../../../shared/i18n/useProspectiveCatalog';
import type { MessageCatalog } from '../../../../domain/schema/i18n/messages';
import { MARKETPLACE_CATALOG } from '../../../../plugins/marketplace/catalog';

export interface DefaultExtensionsGateViewModel {
  /** O portão está na tela: instalando, ou mostrando o que não entrou. */
  active: boolean;
  /** A lista acabou, e o portão só espera "continuar" depois de mostrar o que não entrou. */
  finished: boolean;
  /** Quantas já entraram nesta passada, e o total da passada — para "2 de 5". */
  done: number;
  total: number;
  /** O nome da extensão sendo instalada agora. */
  currentName: string;
  /** As que o servidor não instalou nesta passada, com o motivo como parâmetros da frase. */
  failures: { id: string; name: string; params: Record<string, string> }[];
  dismiss: () => void;
  /**
   * Os textos do portão, já com os pacotes da lista: o escritório que nasce com idioma escolhido recebe
   * o pacote de tradução AQUI, e a tela que mostra a instalação tem de falar o idioma dele.
   */
  catalog: MessageCatalog;
}

/**
 * De quanto em quanto tempo o portão pede ao servidor que retome. Só faz efeito depois de a trava de um
 * passo caído vencer (`ONBOARDING_LOCK_STALE_MS`); até lá o servidor responde que está instalando.
 */
const RESUME_INTERVAL_MS = 60_000;

const BUILTIN_BY_ID = new Map<string, MarketplacePlugin>(
  MARKETPLACE_CATALOG.map((plugin) => [plugin.manifest.id, plugin]),
);

interface Observed {
  tenantId: string;
  state: DefaultExtensionsOnboarding | null;
  /** Toda extensão que esteve pendente enquanto o portão olhava — é o "de N" e a lista do resumo. */
  seen: ReadonlySet<string>;
}

/**
 * Acompanha, na primeira entrada de um escritório novo, a instalação das extensões PADRÃO — que é do
 * SERVIDOR desde a #59 (fase 3): começa quando o escritório nasce e segue sem ninguém com a tela aberta.
 * O portão só mostra o progresso, pede a retomada se a corrente parou, e no fim diz o que não entrou.
 */
export const useDefaultExtensionsGateViewModel = (): DefaultExtensionsGateViewModel => {
  const { currentTenant } = useTenant();
  const { user } = useAuth();
  const { can } = useAuthorization();
  const { extensionOnboardingRepository } = useDI();

  const tenantId = currentTenant?.id ?? null;
  const isOwner = !!user && !!currentTenant && currentTenant.ownerId === user.id;
  const canWatch = isOwner || can(PERMISSION_EXTENSIONS_MANAGE);

  const [observed, setObserved] = useState<Observed | null>(null);
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);

  const subscribe = useMemo(
    () => makeSubscribeDefaultExtensionsOnboardingUseCase(extensionOnboardingRepository),
    [extensionOnboardingRepository],
  );
  const resume = useMemo(
    () => makeResumeDefaultExtensionsOnboardingUseCase(extensionOnboardingRepository),
    [extensionOnboardingRepository],
  );

  useEffect(() => {
    if (!tenantId) return undefined;
    return subscribe.execute(
      tenantId,
      (state) => setObserved((previous) => {
        const seen = new Set(previous?.tenantId === tenantId ? previous.seen : []);
        state?.pending.forEach((id) => seen.add(id));
        return { tenantId, state, seen };
      }),
      (error) => console.error('[defaultExtensions] onboarding:', error.message),
    );
  }, [tenantId, subscribe]);

  // Só vale a lista do escritório CORRENTE: na troca de escritório, a do anterior não pode decidir nada.
  const current = observed !== null && observed.tenantId === tenantId ? observed : null;
  const pending = useMemo(() => current?.state?.pending ?? [], [current]);
  const installing = canWatch && pending.length > 0;

  useEffect(() => {
    if (!installing || tenantId === null) return undefined;
    const ask = () => {
      resume.execute(tenantId).catch((error: unknown) => console.error('[defaultExtensions] resume failed:', error));
    };
    ask();
    const timer = setInterval(ask, RESUME_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [installing, tenantId, resume]);

  const seenIds = useMemo(() => [...(current?.seen ?? [])], [current]);
  // O catálogo só serve para nomear o que está sendo instalado: fora da primeira entrada, não há o que ler.
  const { publicExtensions } = usePublicExtensions({ catalog: seenIds.length > 0 });
  const packageOf = useCallback((id: string): MarketplacePlugin | undefined =>
    publicExtensions.find((entry) => entry.domain === id)?.package ?? BUILTIN_BY_ID.get(id), [publicExtensions]);
  const seenPackages = useMemo(
    () => seenIds.flatMap((id) => {
      const pkg = packageOf(id);
      return pkg ? [pkg] : [];
    }),
    [seenIds, packageOf],
  );
  const catalog = useProspectiveCatalog(seenPackages);
  const nameOf = useCallback((id: string) => {
    const pkg = packageOf(id);
    return (pkg ? resolveLabel(catalog, pkg.manifest.name) : '') || id;
  }, [packageOf, catalog]);

  const failures = useMemo(() => {
    const failed = current?.state?.failed ?? [];
    const reasons = current?.state?.failures ?? {};
    return seenIds
      .filter((id) => failed.includes(id))
      .map((id) => {
        const reason = reasons[id] ?? { message: '@core.marketplace/install.failed' };
        return { id, name: nameOf(id), params: { ...reason.messageParams, detail: reason.message } };
      });
  }, [current, seenIds, nameOf]);

  const finished = canWatch && pending.length === 0 && failures.length > 0 && dismissedFor !== tenantId;
  const dismiss = useCallback(() => setDismissedFor(tenantId), [tenantId]);
  const currentId = current?.state?.installing?.id ?? pending[0] ?? null;

  return {
    active: installing || finished,
    finished,
    done: seenIds.length - pending.length,
    total: seenIds.length,
    currentName: currentId ? nameOf(currentId) : '',
    failures,
    dismiss,
    catalog,
  };
};

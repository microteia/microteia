import { createContext, useContext, useEffect } from 'react';
import type { PublicExtension } from '../domain/entities/PublicExtension';
import type { MarketplacePlugin } from '../domain/entities/MarketplacePlugin';
import type { ExtensionStats } from '../domain/entities/ExtensionReputation';
import type { PublishExtensionOptions, PublishExtensionOutcome } from '../domain/repositories/IPublicExtensionRepository';

/** O que quem chama vai MOSTRAR do marketplace. Só o pedido é assinado (#156). */
export interface PublicExtensionsNeed {
  /** A lista publicada. Pedida por padrão: é o que quase todo chamador lê. */
  catalog?: boolean;
  /** Instalações, votos e selo de publicador: um documento por extensão publicada, e só a página os mostra. */
  reputation?: boolean;
}

export interface PublicExtensionStoreValue {
  /** Começa as assinaturas pedidas. Elas ficam: fechar e reabrir a página não lê tudo de novo. */
  request: (need: Required<PublicExtensionsNeed>) => void;
  publicExtensions: PublicExtension[];
  isLoading: boolean;
  /**
   * Leva ao catálogo a cópia INSTALADA da extensão (`pkg` é ela), só quando está completa. Recusa é
   * exceção com referência de mensagem; a que aceita consentimento é `DependencyRangeRefusal`.
   */
  publish: (pkg: MarketplacePlugin, options?: PublishExtensionOptions) => Promise<PublishExtensionOutcome>;
  approve: (domain: string) => Promise<void>;
  deprecate: (domain: string) => Promise<void>;
  unpublish: (domain: string) => Promise<void>;
  publicOf: (domain: string) => PublicExtension | undefined;
  /** O agregado público por extensão — instalações e votos. Ausente em quem ninguém instalou nem votou. */
  statsById: ReadonlyMap<string, ExtensionStats>;
  /** Os escritórios publicadores verificados pela equipe global. */
  verifiedPublishers: ReadonlySet<string>;
  /** O voto de quem está logado, ou `null` se ainda não votou. Lido sob demanda: só o modal pergunta. */
  myRatingOf: (pluginId: string) => Promise<number | null>;
  /** Vota em nome do escritório atual — as Rules exigem que ele tenha a extensão instalada. */
  rate: (pluginId: string, stars: number) => Promise<void>;
  clearRating: (pluginId: string) => Promise<void>;
  /** Concede ou retira o selo de publicador verificado. Só o SYSTEM — as Rules recusam os demais. */
  setPublisherVerified: (ownerTenantId: string, verified: boolean) => Promise<void>;
}

export const PublicExtensionStoreContext = createContext<PublicExtensionStoreValue | null>(null);

export const usePublicExtensions = (
  { catalog = true, reputation = false }: PublicExtensionsNeed = {},
): PublicExtensionStoreValue => {
  const ctx = useContext(PublicExtensionStoreContext);
  if (!ctx) throw new Error('usePublicExtensions must be used within PublicExtensionStoreProvider');
  const { request } = ctx;
  useEffect(() => { request({ catalog, reputation }); }, [request, catalog, reputation]);
  return ctx;
};

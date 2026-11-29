// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/usecases/plugins/installDefaultExtension.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import type { LocalizedMessage } from '../../schema/i18n/localizedMessage';
import { KERNEL_PLUGIN_PREFIX } from '../../schema/plugin/publicationProof';
import { LocalizedError } from '../../errors/LocalizedError';
import {
  installExtension,
  type InstallActor,
  type InstallExtensionDeps,
  type InstallExtensionInput,
} from './installExtension';

/**
 * As extensões PADRÃO do escritório novo, instaladas pelo SERVIDOR (#59, fase 3) — pela mesma porta
 * da tela de Extensões, mas sem depender de um navegador aberto: o escritório que o `SYSTEM` cria em
 * nome de alguém já está pronto quando essa pessoa entra.
 *
 * Um passo instala UMA extensão da lista e a tira dela. A gravação que a tira dispara o passo
 * seguinte, e é isso que deixa cada passo dentro do teto de uma function — a lista tem até
 * `DEFAULT_EXTENSIONS_MAX` itens, e o pacote de idioma sozinho passa de meio megabyte.
 */

/** A versão ATUAL e aprovada do catálogo — a única que a marca de padrão aponta. */
export interface DefaultCatalogPackage {
  package: MarketplacePlugin;
  version: string;
  publishedBy: string;
  ownerName: string;
  ownerPhotoURL: string | null;
}

export interface DefaultExtensionsInstallDeps {
  install: InstallExtensionDeps;
  onboarding: {
    /** Trava a primeira da lista para `holder`; `null` se não há o que instalar ou outro passo a segura. */
    claim(tenantId: string, holder: string): Promise<string | null>;
    /** Tira da lista; com `failure`, registra em `failed` o motivo. Solta a trava de `holder`. */
    settle(tenantId: string, id: string, holder: string, failure: LocalizedMessage | null): Promise<void>;
  };
  catalogPackage(id: string): Promise<DefaultCatalogPackage | null>;
  /** O pacote embutido na aplicação, da MESMA versão do kernel que roda aqui. */
  builtinPackage(id: string): MarketplacePlugin | null;
  /** Em nome de quem: o DONO do escritório — é dele o escritório, e é ele quem responde pelo que entrou. */
  owner(tenantId: string): Promise<InstallActor>;
  logger: { error(message: string): void };
}

/**
 * A faixa de dependência é aceita: quem escolheu a lista foi o `SYSTEM`, e cada versão do catálogo foi
 * instalada por completo antes de ir para lá. Recusar aqui deixaria o escritório sem a extensão por
 * uma decisão que ninguém está presente para tomar.
 */
const OPTIONS = { acceptDependencyRanges: true } as const;

export const builtinInstallInput = (plugin: MarketplacePlugin): InstallExtensionInput => ({
  package: plugin,
  source: 'builtin',
  version: plugin.manifest.version,
  authorId: '',
  authorName: plugin.manifest.publisher?.name ?? 'Microteia',
  authorPhotoURL: null,
});

const catalogInstallInput = (entry: DefaultCatalogPackage): InstallExtensionInput => ({
  package: entry.package,
  source: 'public',
  version: entry.version,
  authorId: entry.publishedBy,
  authorName: entry.ownerName,
  authorPhotoURL: entry.ownerPhotoURL,
});

const refusalOf = (error: unknown): LocalizedMessage | null =>
  error instanceof LocalizedError
    ? { message: error.message, ...(error.messageParams ? { messageParams: error.messageParams } : {}) }
    : null;

/** Instala uma; devolve o motivo de não ter instalado, ou `null`. */
const installOne = async (deps: DefaultExtensionsInstallDeps, tenantId: string, id: string): Promise<LocalizedMessage | null> => {
  const installed = await deps.install.installed.list(tenantId);
  // Já instalada — um passo anterior caiu depois de instalar e antes de tirar da lista.
  if (installed.some((extension) => extension.id === id)) return null;

  // Do catálogo, se aprovada lá; senão, do bundle. A mesma ordem do portão que instalava no navegador.
  const fromCatalog = await deps.catalogPackage(id);
  const builtin = fromCatalog ? null : deps.builtinPackage(id);
  const input = fromCatalog ? catalogInstallInput(fromCatalog) : builtin ? builtinInstallInput(builtin) : null;
  if (!input) return { message: '@core.marketplace/onboarding.unavailable' };

  const actor = await deps.owner(tenantId);
  /**
   * A dependência EMBUTIDA não está na lista — `defaultInstallPlan` deixa para quem instala —, e a
   * instalação recusa a extensão cuja dependência falta. Entra antes, como entraria pela tela.
   */
  const builtinDependencies = Object.keys(input.package.manifest.dependencies ?? {})
    .filter((dependency) => !dependency.startsWith(KERNEL_PLUGIN_PREFIX)
      && !installed.some((extension) => extension.id === dependency))
    .flatMap((dependency) => {
      const plugin = deps.builtinPackage(dependency);
      return plugin ? [builtinInstallInput(plugin)] : [];
    });
  for (const dependency of builtinDependencies) {
    await installExtension(deps.install, { tenantId, actor, input: dependency, options: OPTIONS });
  }
  await installExtension(deps.install, { tenantId, actor, input, options: OPTIONS });
  return null;
};

/**
 * Um passo da corrente. `holder` identifica o passo (o id do evento que o disparou): um segundo
 * disparo do mesmo evento encontra a trava e sai.
 *
 * Recusa e falha inesperada viram o MESMO desfecho — a extensão sai da lista com o motivo, e a lista
 * segue. Quem instalava pelo navegador podia escolher "tentar de novo"; aqui não há ninguém para
 * escolher, e parar a lista inteira por uma extensão deixaria o escritório sem as outras.
 */
export const installNextDefaultExtension = async (
  deps: DefaultExtensionsInstallDeps,
  tenantId: string,
  holder: string,
): Promise<'idle' | 'installed' | 'failed'> => {
  const id = await deps.onboarding.claim(tenantId, holder);
  if (id === null) return 'idle';

  let failure: LocalizedMessage | null;
  try {
    failure = await installOne(deps, tenantId, id);
  } catch (error) {
    failure = refusalOf(error);
    if (!failure) {
      deps.logger.error(`[defaultExtensions] ${tenantId}/${id}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
      failure = { message: '@core.marketplace/install.failed' };
    }
  }
  await deps.onboarding.settle(tenantId, id, holder, failure);
  return failure ? 'failed' : 'installed';
};

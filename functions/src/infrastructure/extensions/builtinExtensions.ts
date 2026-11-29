import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MarketplacePlugin } from '../../domain/entities/MarketplacePlugin';
import { THEME_MARKETPLACE_PLUGINS } from '../../plugins/marketplace/themes';

/**
 * Onde `scripts/stage-builtin-extensions.cjs` põe os embutidos: `lib/builtin-extensions`, ao lado do
 * `index.js`. Daqui (`lib/infrastructure/extensions`) são dois níveis acima.
 */
const BUILTIN_DIR = join(__dirname, '..', '..', 'builtin-extensions');

const THEMES = new Map(THEME_MARKETPLACE_PLUGINS.map((plugin) => [plugin.manifest.id, plugin]));

/** O id vira nome de arquivo: só o formato de id de extensão, para que nada fora da pasta seja lido. */
const SAFE_ID = /^[a-z0-9][a-z0-9.-]*$/i;

const loaded = new Map<string, MarketplacePlugin | null>();

/**
 * O pacote EMBUTIDO na aplicação, como o navegador o tem no bundle (#59, fase 3) — da mesma versão do
 * kernel que roda esta function. Lido do disco só quando pedido: o pacote de tradução passa de meio
 * megabyte, e nenhuma outra function precisa dele no arranque.
 */
export const builtinExtensionPackage = (id: string): MarketplacePlugin | null => {
  const theme = THEMES.get(id);
  if (theme) return theme;
  if (!SAFE_ID.test(id)) return null;
  if (loaded.has(id)) return loaded.get(id) ?? null;
  const file = join(BUILTIN_DIR, `${id}.json`);
  const plugin = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as MarketplacePlugin : null;
  loaded.set(id, plugin);
  return plugin;
};

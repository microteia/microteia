import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARKETPLACE_CATALOG } from '../src/plugins/marketplace/catalog';
import { THEME_MARKETPLACE_PLUGINS } from '../src/plugins/marketplace/themes';
import { packageRevision } from '../src/domain/usecases/plugins/extensionHistory';
import type { MarketplacePlugin } from '../src/domain/entities/MarketplacePlugin';

const require = createRequire(import.meta.url);
const { BUILTIN_TEMPLATES, stage } = require('./stage-builtin-extensions.cjs') as {
  BUILTIN_TEMPLATES: string[];
  stage: (outputDir: string) => string;
};

const template = (fileName: string): MarketplacePlugin =>
  JSON.parse(readFileSync(join(__dirname, '..', 'extension-templates', fileName), 'utf8')) as MarketplacePlugin;

/**
 * O servidor instala as extensões padrão (#59, fase 3), e uma padrão pode ser embutida. Ele só tem os
 * embutidos que `stage-builtin-extensions.cjs` põe ao lado das functions, mais os temas sincronizados:
 * se o catálogo embutido ganhar uma extensão e a lista não, o escritório novo a perde em silêncio — o
 * passo a dá por "indisponível".
 */
describe('os embutidos que o servidor conhece', () => {
  it('são exatamente o catálogo embutido do navegador', () => {
    const server = [
      ...BUILTIN_TEMPLATES.map((fileName) => template(fileName).manifest.id),
      ...THEME_MARKETPLACE_PLUGINS.map((plugin) => plugin.manifest.id),
    ].sort();
    expect(server).toEqual(MARKETPLACE_CATALOG.map((plugin) => plugin.manifest.id).sort());
  });

  it('são o MESMO pacote do bundle — senão a tela ofereceria "Atualizar" no escritório que acabou de nascer', async () => {
    for (const fileName of BUILTIN_TEMPLATES) {
      const staged = template(fileName);
      const bundled = MARKETPLACE_CATALOG.find((plugin) => plugin.manifest.id === staged.manifest.id) as MarketplacePlugin;
      expect(await packageRevision(staged), fileName).toBe(await packageRevision(bundled));
    }
  });

  it('chegam com o id como nome de arquivo, que é como o servidor os procura', () => {
    const dir = mkdtempSync(join(tmpdir(), 'builtin-'));
    try {
      stage(dir);
      const files = readdirSync(dir).sort();
      expect(files).toEqual(BUILTIN_TEMPLATES.map((fileName) => `${template(fileName).manifest.id}.json`).sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

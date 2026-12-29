#!/usr/bin/env node

/**
 * Põe ao lado das functions compiladas os pacotes EMBUTIDOS — `functions/lib/builtin-extensions/<id>.json`.
 *
 *   node scripts/stage-builtin-extensions.cjs
 *
 * Existe porque o servidor passou a instalar as extensões padrão do escritório novo (#59, fase 3), e uma
 * padrão pode ser embutida — o pacote de tradução é o caso que motivou. Até aqui só o navegador tinha o
 * bundle; agora o compilado das functions leva a MESMA cópia, da mesma versão do kernel.
 *
 * A fonte é `extension-templates/`, e não o `.ts`: é o artefato que `build:extensions --check` já
 * confere contra a fonte no `verify`, e o compilador do SDK não precisa estar construído no `predeploy`.
 * Os temas não estão aqui porque não têm `.json` — chegam ao servidor como código sincronizado
 * (`plugins/marketplace/themes.ts`).
 *
 * Vai para `lib/`, e não para `src/`: não é fonte, e o `pack` já copia `functions/lib` inteiro para o
 * pacote do kernel. `builtinExtensions.test.ts` cobra que esta lista é o catálogo embutido.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');

/** Os embutidos de primeira parte, fora os temas — os mesmos de `MARKETPLACE_CATALOG`. */
const BUILTIN_TEMPLATES = [
  'locale-pt-br.json',
  'agent.json',
  'assistant.json',
  'conversations.json',
  'brasil.json',
  'dashboard.json',
  'calendar.json',
  'business-days.json',
  'news.json',
];

const BUILTIN_EXTENSIONS_DIR = 'builtin-extensions';

const stage = (outputDir = path.join(ROOT, 'functions', 'lib', BUILTIN_EXTENSIONS_DIR)) => {
  // Apaga antes: um embutido que saiu do catálogo não pode continuar instalável pelo servidor.
  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });
  for (const fileName of BUILTIN_TEMPLATES) {
    const content = fs.readFileSync(path.join(ROOT, 'extension-templates', fileName), 'utf8');
    const id = JSON.parse(content)?.manifest?.id;
    if (typeof id !== 'string' || id === '') throw new Error(`${fileName}: manifest.id ausente`);
    fs.writeFileSync(path.join(outputDir, `${id}.json`), content, 'utf8');
  }
  return outputDir;
};

if (require.main === module) {
  const outputDir = stage();
  console.log(`✅ ${BUILTIN_TEMPLATES.length} embutido(s) em ${path.relative(ROOT, outputDir)}`);
}

module.exports = { BUILTIN_TEMPLATES, BUILTIN_EXTENSIONS_DIR, stage };

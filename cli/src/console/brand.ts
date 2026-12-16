import { createHash } from 'node:crypto';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve } from 'node:path';
import type { YamlSections } from '../shared/yaml.js';

/**
 * A identidade da INSTALAÇÃO — o produto que ela é para quem a usa — e o carimbo dela no hosting.
 *
 * Uma instalação costuma ser um produto de um ramo só, e sem isto toda instalação se chamava Microteia,
 * que é a plataforma que a executa. O carimbo tem quatro partes, e cada uma existe por um leitor:
 *
 * - `brand.js` — para o bundle, que desenha a tela de entrada e o menu com ela, e para o service
 *   worker das notificações, que tira dele o ícone.
 * - as imagens em `hosting/brand/` — com o hash no nome, porque o hosting serve imagem com
 *   `max-age` de um dia: trocar o logo sob o mesmo nome deixaria o antigo no ar até amanhã.
 * - o `index.html` reescrito — para quem NÃO roda o JavaScript: a prévia de link do WhatsApp, o
 *   buscador, e o título da aba antes de o bundle subir.
 * - o `manifest.webmanifest` reescrito — para o sistema do celular, que tira dele o nome, o ícone e a
 *   cor do app instalado (#155).
 *
 * Este módulo não importa nada do Console além de tipos: o `vite.config.ts` do repositório o usa
 * para a pasta `brand/`, e o carimbo de lá tem de ser o mesmo daqui.
 */

export interface BrandDeclaration {
  name: string | null;
  tagline: string | null;
  description: string | null;
  logo: string | null;
  icon: string | null;
  accent: string | null;
  /**
   * O endereço público da instalação (`https://curatino.com.br`), quando ela tem domínio próprio.
   * Existe só para a prévia de link: o padrão exige a imagem em endereço COMPLETO, e o WhatsApp, o
   * LinkedIn e o X descartam a relativa. Vazio, vale o endereço do Firebase Hosting do projeto.
   */
  url: string | null;
}

export const EMPTY_BRAND: BrandDeclaration = {
  name: null,
  tagline: null,
  description: null,
  logo: null,
  icon: null,
  accent: null,
  url: null,
};

export const brandFromSections = (sections: YamlSections): BrandDeclaration => {
  const value = (key: keyof BrandDeclaration): string | null => {
    const raw = sections.get('brand')?.get(key) ?? null;
    return raw === null || raw.trim() === '' ? null : raw.trim();
  };
  return {
    name: value('name'),
    tagline: value('tagline'),
    description: value('description'),
    logo: value('logo'),
    icon: value('icon'),
    accent: value('accent'),
    url: value('url'),
  };
};

export const BRAND_STAMP_FILE = 'brand.js';
export const BRAND_ASSETS_DIR = 'brand';

/** O `index.html` como o pacote o trouxe. Fica FORA de `hosting/` para não ser servido. */
export const PRISTINE_INDEX_FILE = 'index.pristine.html';

export const APP_MANIFEST_FILE = 'manifest.webmanifest';

/** O manifesto do app como o pacote o trouxe — fora de `hosting/`, como o `index.html`. */
export const PRISTINE_MANIFEST_FILE = 'manifest.pristine.webmanifest';

/**
 * O menor ícone que o Chrome aceita para oferecer a instalação, e ele exige quadrado. Um ícone fora
 * disso não deixa o app com um desenho ruim: deixa o celular sem oferecer a instalação, calado.
 */
export const APP_ICON_MIN_SIZE = 144;

/** A cor de fundo da abertura do app. Branca: o tema é de cada pessoa, e o manifesto é um só. */
const APP_BACKGROUND = '#ffffff';

/**
 * O logo é baixado em toda visita à tela de entrada, antes de qualquer outra coisa. Um arquivo de
 * vários megabytes ali é quase sempre a exportação errada do designer, não uma escolha.
 */
export const BRAND_IMAGE_MAX_BYTES = 1024 * 1024;

const LOGO_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

const ICON_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const ACCENT_PATTERN = /^#[0-9a-f]{6}$/i;

export interface BrandAsset {
  /** Caminho absoluto do arquivo de quem instala. */
  source: string;
  /** Caminho relativo à raiz do hosting: `brand/logo-1a2b3c4d.png`. */
  target: string;
  contentType: string;
  /** Largura e altura de um PNG, lidas do cabeçalho. Nulo noutro formato, ou num cabeçalho ilegível. */
  pngSize: { width: number; height: number } | null;
}

export interface BrandStamp {
  /** O conteúdo de `brand.js`. Escrito sempre — ver `applyBrandStamp`. */
  contents: string;
  assets: BrandAsset[];
  /** Reescreve o `index.html` ORIGINAL do pacote. Sem identidade, devolve-o intacto. */
  rewriteHtml: (html: string) => string;
  /** Reescreve o `manifest.webmanifest` ORIGINAL do pacote. Sem identidade, devolve-o intacto. */
  rewriteManifest: (manifest: string) => string;
  /** O que a identidade declarada não alcançou, para a saída do deploy dizer em vez de calar. */
  notes: string[];
  /** Uma linha para a saída do deploy; nulo quando a instalação mantém a identidade da plataforma. */
  summary: string | null;
}

/**
 * Se o `brand.js` atribui uma identidade. Só linha de CÓDIGO conta: o arquivo vazio que viaja no
 * pacote mostra a atribuição num comentário de exemplo, e uma busca no texto inteiro o tomava por
 * carimbado — o `pack` recusava todo build.
 */
export const carriesBrandStamp = (contents: string): boolean =>
  contents.split('\n').some((line) => !line.trimStart().startsWith('//') && /__MICROTEIA_BRAND__\s*=/.test(line));

const NO_BRAND_JS = '// No "brand:" declared for this installation: it shows the Microteia identity.\n';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** O IHDR é sempre o primeiro bloco do PNG: a largura e a altura ficam em posição fixa. */
const readPngSize = (bytes: Buffer): BrandAsset['pngSize'] =>
  bytes.length >= 24 && bytes.subarray(0, 8).equals(PNG_SIGNATURE)
    ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
    : null;

const servesAsAppIcon = (asset: BrandAsset | null): asset is BrandAsset =>
  asset?.pngSize != null
  && asset.pngSize.width === asset.pngSize.height
  && asset.pngSize.width >= APP_ICON_MIN_SIZE;

const loadImage = async (
  baseDir: string,
  path: string,
  field: string,
  types: Record<string, string>,
  fileLabel: string,
): Promise<BrandAsset> => {
  const source = resolve(baseDir, path);
  const extension = extname(source).toLowerCase();
  const contentType = types[extension];
  if (contentType === undefined) {
    throw new Error(
      `${fileLabel}: brand.${field} must be one of ${Object.keys(types).join(', ')} — got "${path}".`,
    );
  }
  const bytes = await readFile(source).catch(() => {
    throw new Error(`${fileLabel}: brand.${field} points to "${path}", which does not exist.`);
  });
  if (bytes.length === 0) throw new Error(`${fileLabel}: brand.${field} "${path}" is empty.`);
  if (bytes.length > BRAND_IMAGE_MAX_BYTES) {
    throw new Error(
      `${fileLabel}: brand.${field} "${path}" has ${Math.ceil(bytes.length / 1024)} KB; the limit is `
      + `${BRAND_IMAGE_MAX_BYTES / 1024} KB. It loads on every visit to the sign-in screen — export a smaller one.`,
    );
  }
  const digest = createHash('sha256').update(bytes).digest('hex').slice(0, 8);
  return {
    source,
    target: `${BRAND_ASSETS_DIR}/${field}-${digest}${extension}`,
    contentType,
    pngSize: readPngSize(bytes),
  };
};

const escapeAttribute = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/**
 * Uma referência `@namespace/chave` só se resolve com o catálogo, dentro do bundle. No HTML ela
 * apareceria crua na prévia do link, e por isso ali ela é tratada como ausente.
 */
const plainText = (value: string | null): string | null =>
  value === null || value.startsWith('@') ? null : value;

const rewriteMeta = (
  html: string,
  attribute: 'name' | 'property',
  key: string,
  next: (current: string) => string,
): string =>
  html.replace(
    new RegExp(`(<meta\\s+${attribute}="${key.replace(/[.:]/g, '\\$&')}"\\s+content=")([^"]*)(")`, 'g'),
    (_match, before: string, current: string, after: string) => `${before}${escapeAttribute(next(current))}${after}`,
  );

const setMeta = (html: string, attribute: 'name' | 'property', key: string, value: string): string =>
  rewriteMeta(html, attribute, key, () => value);

/** As duas tags de imagem da prévia de link — a do Open Graph e a do X. */
const PREVIEW_IMAGES: ReadonlyArray<['name' | 'property', string]> = [
  ['property', 'og:image'],
  ['name', 'twitter:image'],
];

/**
 * Só a ORIGEM: a imagem é servida da raiz do hosting, e um caminho no endereço declarado a
 * deslocaria para um lugar onde ela não existe.
 */
const parseOrigin = (value: string, fileLabel: string): string => {
  const parsed = URL.canParse(value) ? new URL(value) : null;
  if (parsed === null || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    || parsed.pathname !== '/' || parsed.search !== '' || parsed.hash !== '') {
    throw new Error(`${fileLabel}: brand.url must be the address of the site, like https://app.example.com — got "${value}".`);
  }
  return parsed.origin;
};

/** Completa o caminho da raiz com a origem; o endereço já completo passa intacto. */
const absolute = (origin: string | null, path: string): string =>
  origin !== null && path.startsWith('/') && !path.startsWith('//') ? `${origin}${path}` : path;

/**
 * `defaultOrigin` é o endereço que a instalação tem sem domínio próprio — o `web.app` do projeto, que
 * só quem chama conhece. Nulo, a imagem da prévia fica relativa, como vinha no pacote.
 */
export const buildBrandStamp = async (
  baseDir: string,
  declaration: BrandDeclaration,
  fileLabel: string,
  defaultOrigin: string | null = null,
): Promise<BrandStamp> => {
  const origin = declaration.url === null ? defaultOrigin : parseOrigin(declaration.url, fileLabel);
  // A imagem relativa que o pacote traz (o logo da plataforma) também não aparece na prévia: a
  // instalação SEM identidade própria ganha o endereço completo do mesmo jeito.
  const absolutePreviewImages = (html: string): string => PREVIEW_IMAGES.reduce(
    (out, [attribute, key]) => rewriteMeta(out, attribute, key, (current) => absolute(origin, current)),
    html,
  );

  if (declaration.name === null) {
    // `url` é o endereço da instalação, não parte da identidade: vale também sem ela.
    const stray = (Object.keys(declaration) as Array<keyof BrandDeclaration>)
      .filter((key) => key !== 'name' && key !== 'url' && declaration[key] !== null);
    if (stray.length > 0) {
      throw new Error(
        `${fileLabel}: brand.name is empty, but ${stray.map((key) => `brand.${key}`).join(', ')} `
        + 'is set. Fill in the name, or clear the whole block to keep the Microteia identity.',
      );
    }
    return {
      contents: NO_BRAND_JS,
      assets: [],
      rewriteHtml: absolutePreviewImages,
      rewriteManifest: (manifest) => manifest,
      notes: [],
      summary: null,
    };
  }

  if (declaration.accent !== null && !ACCENT_PATTERN.test(declaration.accent)) {
    throw new Error(`${fileLabel}: brand.accent must be a color like #1f6feb — got "${declaration.accent}".`);
  }

  const logo = declaration.logo === null
    ? null
    : await loadImage(baseDir, declaration.logo, 'logo', LOGO_TYPES, fileLabel);
  const icon = declaration.icon === null
    ? null
    : await loadImage(baseDir, declaration.icon, 'icon', ICON_TYPES, fileLabel);

  // O ícone do app FORA da página — o atalho da tela de início e a notificação. Só PNG: o iOS não
  // aceita outro formato no atalho, e o Chrome não desenha SVG na notificação. Sem nenhum, fica o da
  // plataforma: tirar o link não adiantaria, porque o iOS pede `/apple-touch-icon.png` por conta própria.
  const appIcon = [icon, logo].find((asset) => asset?.contentType === 'image/png') ?? null;

  const stamped = {
    name: declaration.name,
    tagline: declaration.tagline,
    description: declaration.description,
    logo: logo === null ? null : `/${logo.target}`,
    accent: declaration.accent === null ? null : declaration.accent.toLowerCase(),
    appIcon: appIcon === null ? null : `/${appIcon.target}`,
  };

  // `globalThis`, e não `window`: o service worker das notificações também importa este arquivo, e
  // lá não há `window`. Na página os dois são o mesmo objeto.
  const contents = '// Stamped by "microteia deploy" from the "brand:" block. Do not edit: the next deploy\n'
    + '// rewrites it.\n'
    + `globalThis.__MICROTEIA_BRAND__ = ${JSON.stringify(stamped, null, 2)};\n`;

  const name = plainText(declaration.name);
  const tagline = plainText(declaration.tagline);
  const description = plainText(declaration.description) ?? tagline;
  // O ícone da aba cai no logo: um PNG ou SVG serve aos dois, e a aba com o logo da plataforma ao
  // lado do nome do produto era justamente o que esta identidade veio corrigir.
  const tabIcon = icon ?? logo;

  const rewriteHtml = (html: string): string => {
    let out = html;
    if (name !== null) {
      const title = tagline === null ? name : `${name} — ${tagline}`;
      out = out.replace(/<title>[^<]*<\/title>/, `<title>${escapeAttribute(title)}</title>`);
      out = setMeta(out, 'property', 'og:title', title);
      out = setMeta(out, 'name', 'twitter:title', title);
      out = setMeta(out, 'property', 'og:image:alt', name);
      const summary = description ?? name;
      out = setMeta(out, 'name', 'description', summary);
      out = setMeta(out, 'property', 'og:description', summary);
      out = setMeta(out, 'name', 'twitter:description', summary);
    }
    if (logo !== null) {
      for (const [attribute, key] of PREVIEW_IMAGES) out = setMeta(out, attribute, key, `/${logo.target}`);
    }
    if (tabIcon !== null) {
      out = out.replace(
        /<link\s+rel="icon"[^>]*>/,
        `<link rel="icon" type="${tabIcon.contentType}" href="/${tabIcon.target}" />`,
      );
    }
    if (appIcon !== null) {
      out = out.replace(/<link\s+rel="apple-touch-icon"[^>]*>/, `<link rel="apple-touch-icon" href="/${appIcon.target}" />`);
    }
    return absolutePreviewImages(out);
  };

  // O ícone do app INSTALADO é mais exigente que o do atalho e o da notificação (`appIcon`): precisa ser
  // quadrado e ter tamanho. Entra só com `purpose: any` — declarar `maskable` um ícone que não foi
  // desenhado com margem faria o Android cortar as bordas dele.
  const installIcon = [icon, logo].find(servesAsAppIcon) ?? null;
  const rewriteManifest = (manifest: string): string => {
    const out = JSON.parse(manifest) as Record<string, unknown>;
    if (name !== null) {
      out.name = name;
      out.short_name = name;
    }
    // Sem cor declarada, neutra: a cor da plataforma na barra do app seria marca nossa no produto dele.
    out.theme_color = stamped.accent ?? APP_BACKGROUND;
    if (installIcon?.pngSize != null) {
      const { width, height } = installIcon.pngSize;
      out.icons = [{ src: `/${installIcon.target}`, sizes: `${width}x${height}`, type: 'image/png', purpose: 'any' }];
    }
    return `${JSON.stringify(out, null, 2)}\n`;
  };
  const notes = installIcon !== null ? [] : [
    'the app installed on a phone keeps the Microteia icon: brand.icon (or brand.logo) must be a square PNG '
    + `of at least ${APP_ICON_MIN_SIZE}x${APP_ICON_MIN_SIZE} — 512x512 is recommended.`,
  ];

  const details = [
    logo === null ? null : 'logo',
    icon === null ? null : 'icon',
    stamped.accent === null ? null : `accent ${stamped.accent}`,
    declaration.url === null ? null : `at ${origin}`,
  ].filter((detail): detail is string => detail !== null);

  return {
    contents,
    assets: [logo, icon].filter((asset): asset is BrandAsset => asset !== null),
    rewriteHtml,
    rewriteManifest,
    notes,
    summary: details.length === 0 ? declaration.name : `${declaration.name} (${details.join(', ')})`,
  };
};

/**
 * O arquivo como o pacote o trouxe, guardado na primeira vez. Nulo quando o pacote não o traz: o Console
 * é versionado à parte, e um kernel anterior ao #155 não tem manifesto de app.
 */
const pristineOf = async (served: string, kept: string): Promise<string | null> => {
  const saved = await readFile(kept, 'utf8').catch(() => null);
  if (saved !== null) return saved;
  const original = await readFile(served, 'utf8').catch((failure: NodeJS.ErrnoException) => {
    if (failure.code === 'ENOENT') return null;
    throw failure;
  });
  if (original !== null) await writeFile(kept, original);
  return original;
};

/**
 * Aplica o carimbo a `install/`. O HTML (e o manifesto do app) é reescrito a partir do ORIGINAL do pacote, guardado na
 * primeira vez: reescrever o já reescrito deixava no ar o nome de um deploy anterior quando o bloco
 * era esvaziado. O `unpack` troca `install/` inteiro, e com ele o original — que é o que deve
 * acontecer, porque o kernel novo pode trazer outro `index.html`.
 *
 * `brand.js` e `hosting/brand/` são escritos SEMPRE, inclusive vazios, pelo mesmo motivo do carimbo
 * das extensões pré-login: pular a escrita deixaria no ar o que o deploy anterior carimbou.
 */
export const applyBrandStamp = async (install: string, stamp: BrandStamp): Promise<void> => {
  const hosting = join(install, 'hosting');
  const indexPath = join(hosting, 'index.html');
  const html = await pristineOf(indexPath, join(install, PRISTINE_INDEX_FILE));
  if (html === null) throw new Error(`${indexPath} is missing: run "microteia unpack" again.`);
  await writeFile(indexPath, stamp.rewriteHtml(html));

  const manifestPath = join(hosting, APP_MANIFEST_FILE);
  const manifest = await pristineOf(manifestPath, join(install, PRISTINE_MANIFEST_FILE));
  if (manifest !== null) await writeFile(manifestPath, stamp.rewriteManifest(manifest));

  await rm(join(hosting, BRAND_ASSETS_DIR), { recursive: true, force: true });
  for (const asset of stamp.assets) {
    const target = join(hosting, asset.target);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(asset.source, target);
  }
  await writeFile(join(hosting, BRAND_STAMP_FILE), stamp.contents);
};

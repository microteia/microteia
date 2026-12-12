import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { compareVersions } from '../kernel/manifest.js';
import { CLI_VERSION } from '../shared/paths.js';
import { CONSOLE_CHANGELOG, changelogVersions } from '../vendor/changelogs.js';
import { parseYamlSections } from '../shared/yaml.js';
import { brandFromSections } from './brand.js';
import type { BrandDeclaration } from './brand.js';

/**
 * Um Environment é UMA instalação da Microteia associada a UM projeto Firebase. Nada além disso por
 * enquanto: organização, staging e promoção entre ambientes são conceitos que ainda não existem, e
 * inventá-los agora seria decidir sem saber.
 */
export interface Environment {
  project: { name: string };
  environment: { id: string; name: string };
  firebase: { projectId: string | null; region: string };
  /**
   * `version` é o kernel EM VIGOR nesta instalação — quem o grava é o `unpack`, que é o comando que o
   * põe no lugar. `deployed` é o que já foi publicado no projeto, gravado pelo `deploy`.
   *
   * São dois porque a separação entre `unpack` e `deploy` é o contrato: existe um intervalo legítimo em
   * que o pacote está no lugar e não foi publicado. Um campo só mentia numa das duas pontas — e mentia
   * na que se olha, porque o `MICROTEIA.md` reescrito pelo `unpack` já anunciava a versão nova enquanto
   * o `microteia.yaml` ao lado dele seguia na anterior.
   */
  kernel: { version: string | null; deployed: string | null };
  /**
   * Quais Cloud Functions de EXTENSÃO já foram deployadas neste projeto, e de QUEM. Fica aqui, e não no
   * banco, porque é estado da instalação e não do escritório — e é o que permite ao `provision`
   * deployar só o delta e reconhecer o que ficou órfão depois de uma desinstalação.
   *
   * `nome@pluginId` separado por vírgula — ver `appliedFunctions.ts`, que o lê e o escreve. O escalar é
   * porque o leitor de YAML daqui entende mapas de dois níveis e escalares, e trazer sequências para
   * guardar meia dúzia de pares seria pagar caro pela generalidade. Uma entrada sem `@` é o que uma
   * instalação anterior ao dono gravou, e continua valendo.
   */
  backend: {
    functions: string | null;
    /**
     * Uma impressão digital por parâmetro de backend já aplicado (`NOME:digest`), para o
     * provisionamento reconhecer o valor que foi preenchido ou trocado DEPOIS do deploy — ver
     * `backendParameters.ts`. Sem isso, a function deployada continua com o valor anterior e nenhum
     * comando repara nisso.
     */
    parameters: string | null;
    /**
     * Os índices compostos declarados por causa de uma extensão — ver `backendIndexes.ts`. Fica na
     * RAIZ porque tem de sobreviver ao `unpack`, que apaga `.microteia/install/` inteiro e devolve o
     * `firestore.indexes.json` do pacote, que é só a baseline.
     */
    indexes: string | null;
    /**
     * O que o `deploy` deixou de alerta (#137): `monitoring` (canais e políticas) e/ou `budget`, separados
     * por vírgula. É o que faz a chave esvaziada REMOVER o que a Microteia criou, e a instalação que nunca
     * declarou alerta não fazer chamada nenhuma. O que existe é achado no Google, não por aqui.
     */
    alerts: string | null;
  };
  /**
   * As extensões que a instalação carrega ANTES do login — os pacotes compilados que `deploy` carimba
   * em `microteia-extensions.js`. É por aqui que um SSO chega à tela de entrada: ali não há escritório,
   * logo não há como ler o que um escritório instalou.
   *
   * É uma lista de CAMINHOS, e é deliberado que seja explícita. Varrer `extensions/` poria no ar um
   * rascunho de autoria — aquele diretório é onde se escreve, não o que roda. Carimbar é um ato, e
   * escrever o caminho aqui é o ato.
   *
   * Escalar separado por vírgula, como `backend.functions`, pela mesma razão: o leitor de YAML daqui
   * entende mapas de dois níveis e escalares.
   */
  login: { extensions: string | null };
  /**
   * A identidade da instalação — o produto que ela é para quem a usa. `deploy` a carimba em
   * `brand.js`, copia as imagens para `hosting/brand/` e reescreve o título e as prévias de link do
   * `index.html`. Ver `brand.ts`.
   *
   * Mora aqui pelo mesmo motivo de `login`: a tela de entrada roda acima de qualquer escritório, e o
   * que ela mostra só pode vir do que quem instala declarou. As imagens ficam ao lado deste arquivo,
   * nunca em `.microteia/`, que o `unpack` apaga inteiro.
   */
  brand: BrandDeclaration;
  /**
   * Quem é avisado quando o backend da instalação falha (#137) — ver `alerts.ts`. Mora aqui, e não no
   * banco, porque o alerta é do PROJETO, acima de qualquer escritório. Vazio: alerta nenhum.
   */
  alerts: { email: string | null; budget: string | null; reads: string | null };
}


/**
 * O projeto nunca recebeu deploy nenhum desta instalação.
 *
 * Lê `deployed`, e nunca `version`: o `unpack` grava `version` ANTES do primeiro deploy, então
 * perguntar por ele respondia "não é a primeira vez" justamente na primeira. Foi assim que a primeira
 * instalação subia sem `--force` — sem política de limpeza do Artifact Registry e com os gatilhos de
 * `retry: true` recusados — e só o escritório novo pagava, porque é o único que passa por ali.
 */
export const isFirstDeploy = (environment: Environment): boolean => environment.kernel.deployed === null;

/**
 * O `deployed` que um `deploy` deixa gravado.
 *
 * O número só avança quando o passo de functions rodou e nada falhou (#99). Ele era gravado antes de o
 * comando olhar as falhas: seis gatilhos novos ficaram fora do ar e o arquivo dizia `deployed: 9.306.0`.
 * O aviso de falha morreu com o terminal, e o carimbo era o único registro que sobrava. E o
 * `--only hosting` também avançava o número sem que function nenhuma tivesse subido.
 *
 * Manter o anterior tem um efeito que se quer: a primeira instalação que falha continua `null`, e o
 * deploy seguinte repete o `--force` da primeira vez.
 */
export const deployedAfter = (
  previous: string | null,
  version: string,
  run: { functions: boolean; failed: boolean },
): string | null => (run.functions && !run.failed ? version : previous);

export const ENVIRONMENT_FILE = 'microteia.yaml';

const needsQuotes = (value: string): boolean =>
  value === ''
  || /^[-?:,[\]{}#&*!|>'"%@`]/.test(value)
  || value.includes(': ')
  || value.includes(' #')
  || /^(true|false|null|yes|no|on|off)$/i.test(value)
  || /^-?\d+(\.\d+)?$/.test(value)
  || value.trim() !== value;

const quote = (value: string | null): string => {
  if (value === null) return 'null';
  if (!needsQuotes(value)) return value;
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
};

export const parseEnvironment = (source: string): Environment => {
  const sections = parseYamlSections(source, ENVIRONMENT_FILE);

  const required = (section: string, key: string): string => {
    const value = sections.get(section)?.get(key);
    if (value === undefined || value === null || value === '') {
      throw new Error(`${ENVIRONMENT_FILE} is missing ${section}.${key}.`);
    }
    return value;
  };

  const optional = (section: string, key: string): string | null =>
    sections.get(section)?.get(key) ?? null;

  return {
    project: { name: required('project', 'name') },
    environment: {
      id: required('environment', 'id'),
      name: required('environment', 'name'),
    },
    firebase: {
      projectId: optional('firebase', 'projectId'),
      region: required('firebase', 'region'),
    },
    kernel: {
      version: optional('kernel', 'version'),
      deployed: optional('kernel', 'deployed'),
    },
    backend: {
      functions: optional('backend', 'functions'),
      parameters: optional('backend', 'parameters'),
      indexes: optional('backend', 'indexes'),
      alerts: optional('backend', 'alerts'),
    },
    login: { extensions: optional('login', 'extensions') },
    brand: brandFromSections(sections),
    alerts: {
      email: optional('alerts', 'email'),
      budget: optional('alerts', 'budget'),
      reads: optional('alerts', 'reads'),
    },
  };
};

export const serializeEnvironment = (environment: Environment): string => `# Microteia installation.
#
# Created by "microteia init" and completed by "microteia connect" and "microteia deploy".
# It describes ONE installation bound to ONE Firebase project. It holds no credentials and is safe
# to keep next to your own Cloud Functions — but it is specific to this installation, so it does not
# belong in a shared repository.

project:
  name: ${quote(environment.project.name)}

environment:
  id: ${quote(environment.environment.id)}
  name: ${quote(environment.environment.name)}

firebase:
  projectId: ${quote(environment.firebase.projectId)}
  # The region the kernel is compiled for. Cloud Functions are pinned to it, and Firestore must be
  # in the same region or its triggers will never fire. Changing it here does not move anything.
  region: ${quote(environment.firebase.region)}

kernel:
  # The version in place in this installation, written by "microteia unpack".
  version: ${quote(environment.kernel.version)}
  # The version already published to the Firebase project, written by "microteia deploy". It trails
  # the one above between taking a package and publishing it, which is what those two commands are
  # separate for.
  deployed: ${quote(environment.kernel.deployed)}

backend:
  # Cloud Functions deployed because an installed extension asked for them. Managed by
  # "microteia provision" — editing it by hand only makes the next run deploy or keep the wrong set.
  functions: ${quote(environment.backend.functions)}
  # A fingerprint of each backend setting already applied from .env.<projectId> (next to this file).
  # It is how "microteia provision" notices a setting filled in after the deploy and redeploys the
  # functions that carry it. It holds no value, only a salted digest of each one — editing it by hand only makes
  # the next run redeploy, or skip, the wrong set.
  parameters: ${quote(environment.backend.parameters)}
  # Composite indexes declared because an installed extension asked for them. It has to live here,
  # and not only in the unpacked package, because "microteia unpack" replaces that whole directory
  # and the package carries only the kernel's own indexes. Without it, a kernel upgrade made
  # "firebase deploy" offer to delete the indexes of every extension. Managed by
  # "microteia provision".
  indexes: ${quote(environment.backend.indexes)}
  # What "microteia deploy" left for the alerts below: "monitoring" (channels and policies) and/or
  # "budget". With the key cleared, the next deploy removes them — only the ones it created.
  alerts: ${quote(environment.backend.alerts)}

login:
  # Compiled extension packages (.json) to load BEFORE anyone signs in — this is how a corporate SSO
  # reaches the sign-in screen, since there is no organization to read it from yet. Comma-separated
  # paths, relative to this file. "microteia deploy" stamps them into microteia-extensions.js and
  # refuses a package that contributes to none of the points that work before sign-in.
  #
  # Nothing stamped here runs JavaScript: the packages load as untrusted, so only declarations apply.
  # To USE an extension inside the organization, install it from the Extensions screen instead.
  extensions: ${quote(environment.login.extensions)}

brand:
  # The identity of the product this installation is — what people see on the sign-in screen, at
  # the top of the menu, in the browser tab and in link previews. Leave "name" empty to keep the
  # Microteia identity. "microteia deploy" stamps it; the platform signature then moves to a small
  # watermark in the corner of the workspace.
  #
  # Texts are shown as written. To translate one, use a message reference ("@namespace/key") from an
  # extension stamped in "login.extensions".
  name: ${quote(environment.brand.name)}
  # Short line under the name, at the top of the menu.
  tagline: ${quote(environment.brand.tagline)}
  # Sentence on the sign-in screen and in link previews. Empty: the tagline.
  description: ${quote(environment.brand.description)}
  # Images, relative to this file — keep them next to it, never inside .microteia/. Logo: PNG, SVG,
  # WebP or JPEG. Icon (browser tab): PNG, SVG or ICO. Empty logo: the Microteia logo. The first PNG
  # of the two also becomes the iPhone home-screen icon — a square 180×180 PNG icon fits it best.
  logo: ${quote(environment.brand.logo)}
  icon: ${quote(environment.brand.icon)}
  # Accent color, as #rrggbb. It replaces the accent of every theme. Empty: the theme decides.
  accent: ${quote(environment.brand.accent)}
  # The public address, when the installation has its own domain (https://app.example.com). Link
  # previews need the image at a full address. Empty: the project's https://<project>.web.app.
  url: ${quote(environment.brand.url)}

alerts:
  # Who is told by e-mail when the backend of this installation breaks: a scheduled automation the
  # server clock gave up on, or a Cloud Function killed for exceeding its memory. Comma-separated
  # addresses. "microteia deploy" creates the notification channels and the alert policies in this
  # project's Cloud Monitoring, labelled microteia-managed; clearing it removes only those. Empty: no
  # alerts. "microteia test-alerts" sends a test through the whole path.
  email: ${quote(environment.alerts.email)}
  # A monthly budget for this project, in the currency of its billing account (50, or 49.90). The
  # addresses above are told at 50 %, 90 % and 100 % of it; the billing account's administrators keep
  # getting Google's own e-mails. Needs alerts.email, and Billing Account Costs Manager on the billing
  # account. Empty: no budget — and clearing it removes only the one Microteia created.
  budget: ${quote(environment.alerts.budget)}
  # Firestore document reads in any 24 hours above which the addresses above are told (150000). Reads
  # are what the Firestore bill grows with, and a function failing and being retried shows here first,
  # with nobody using the application. Pick a number well above a normal day. Needs alerts.email.
  # Empty: no such alert.
  reads: ${quote(environment.alerts.reads)}
`;

/**
 * O Console que deixou esta instalação como ela está, quando ele é MAIS NOVO que o que está rodando.
 *
 * O sinal é o topo do `CONSOLE-VERSIONS.md` da raiz, que o `unpack` sobrepõe com o histórico do próprio
 * binário — é, portanto, o último Console que trocou o kernel ali. Nenhum campo novo foi inventado para
 * isso, e é deliberado: um Console antigo apagaria o campo que ele não conhece, que é o defeito inteiro.
 *
 * Sem o arquivo (instalação anterior a ele, ou apagado) não há o que comparar, e nada é recusado.
 */
export const newerConsoleThanThis = async (root: string): Promise<string | null> => {
  const contents = await readFile(join(root, CONSOLE_CHANGELOG), 'utf8').catch(() => null);
  const latest = contents === null ? undefined : changelogVersions(contents)[0];
  return latest !== undefined && compareVersions(latest, CLI_VERSION) > 0 ? latest : null;
};

/**
 * Lê o `microteia.yaml` — e RECUSA quando um Console mais novo já passou por aqui.
 *
 * Um Console antigo reescreve este arquivo só com as seções que conhece, e sobrepõe o
 * `CONSOLE-VERSIONS.md` e o `MICROTEIA.md` com os textos dele. Nada disso falha: a configuração que ele
 * não conhece some, e o histórico volta meses, em silêncio. Foi o que aconteceu quando uma cópia
 * esquecida do Console, numa pasta da instalação, rodou o `unpack` — o bloco `login:` desapareceu, e o
 * histórico do Console perdeu trinta versões.
 *
 * A recusa fica aqui porque este é o primeiro passo de todo comando que AGE sobre a instalação, antes de
 * qualquer escrita. O `--version` lê o arquivo por outro caminho, e continua respondendo.
 */
export const readEnvironment = async (path: string): Promise<Environment> => {
  let environment: Environment;
  try {
    environment = parseEnvironment(await readFile(path, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(`No ${ENVIRONMENT_FILE} here. Run "microteia init" first.`, { cause: error });
    }
    throw error;
  }

  const newer = await newerConsoleThanThis(dirname(path));
  if (newer !== null) {
    throw new Error(
      `This installation was last updated by Microteia Console ${newer}, and this is ${CLI_VERSION}.\n`
      + `An older Console rewrites ${ENVIRONMENT_FILE} without the settings it does not know, and replaces\n`
      + `${CONSOLE_CHANGELOG} with an older history, so it stops here. Update it with "npm i -g @microteia/console",\n`
      + 'and check that the "microteia" you ran is that one, not a copy left in a folder.',
    );
  }

  return environment;
};

export const writeEnvironment = async (path: string, environment: Environment): Promise<void> => {
  await writeFile(path, serializeEnvironment(environment));
};

export const slug = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

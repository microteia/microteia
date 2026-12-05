import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import type { MarketplacePlugin } from '../../domain/entities/MarketplacePlugin';
import { compareSemVer, parseSemVer } from '../../domain/schema/plugin/semver';
import { packageFingerprint, parsePackage } from '../../domain/usecases/plugins/packageSerialization';
import { INSTALLED_CATALOG_FILE, readInstalledCatalog } from './installedCatalog';

/**
 * A versão conferida contra o que já saiu daqui — o `dist/<id>.json` do build anterior, o topo do
 * `VERSIONS.md` e a versão que o retrato da instalação diz que o escritório roda (#115).
 *
 * A regra "toda mudança sobe `manifest.version`" estava em três textos, e nenhuma ferramenta a
 * conferia. O agente que não abria o AGENTS.md entregava o pacote alterado sob o número antigo, e o
 * escritório que já tinha aquela versão nunca via a atualização. O texto continua; agora ele é cobrado.
 *
 * - `not-raised`: o conteúdo mudou em relação ao `dist/` e a versão é a mesma. RECUSA no `build`, a
 *   não ser que `--same-version` / `sameVersion` diga que é a correção de uma versão já subida nesta
 *   mesma mudança, ainda não publicada — o único caso legítimo, e que só quem escreve sabe distinguir.
 * - `below-built`: a versão é MENOR que a do `dist/`. Recusa pelo mesmo caminho: sobrescrever um build
 *   mais novo com um mais velho é quase sempre um número digitado errado.
 * - `changelog-behind`: o topo do `VERSIONS.md` não é `manifest.version`. Aviso.
 * - `below-installed`: a versão é menor que a instalada no escritório do retrato. Aviso: voltar de
 *   versão é permitido lá, mas raramente é o que se quis.
 *
 * O conteúdo é comparado SEM a versão: só subir o número não é "mudança", e um rebuild sem alteração
 * não acusa nada. A impressão é a mesma da instalação (`packageFingerprint`), para que "mudou" aqui
 * signifique o mesmo que "updated" lá.
 */
export type VersionFindingStatus = 'not-raised' | 'below-built' | 'changelog-behind' | 'below-installed';

export interface VersionFinding {
  status: VersionFindingStatus;
  /** Recusa o `build` (contornável com `sameVersion`). Os outros só avisam. */
  refuses: boolean;
  detail: string;
}

export interface VersionGuardInput {
  /** O `dist/<id>.json` anterior, se houver e se for um pacote legível. */
  built: { path: string; package: MarketplacePlugin } | null;
  /** O `VERSIONS.md` ao lado do `plugin.ts`, se houver. */
  changelog: { path: string; text: string } | null;
  /** A versão que o retrato da instalação registra para este id, se houver. */
  installed: { version: string; office: string } | null;
}

/** Sem a versão: subir o número sozinho não conta como conteúdo alterado. */
const contentFingerprint = (pkg: MarketplacePlugin): string =>
  packageFingerprint({ ...pkg, manifest: { ...pkg.manifest, version: '' } });

/**
 * A versão da primeira entrada do `VERSIONS.md` — `#### [1.2.0] — 2026-12-04`. O molde que o `create`
 * gera traz um exemplo dentro de `<!-- -->`, acima da primeira entrada real; o comentário sai antes,
 * senão o exemplo seria lido como a versão do topo.
 */
export const topChangelogVersion = (text: string): string | null => {
  const withoutComments = text.replace(/<!--[\s\S]*?-->/g, '');
  const match = /^#{1,6}\s*\[?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\]?/m.exec(withoutComments);
  return match ? match[1] : null;
};

const compare = (a: string, b: string): number | null => {
  const left = parseSemVer(a);
  const right = parseSemVer(b);
  return left === null || right === null ? null : compareSemVer(left, right);
};

export const versionFindings = (pkg: MarketplacePlugin, input: VersionGuardInput): VersionFinding[] => {
  const { id, version } = pkg.manifest;
  const findings: VersionFinding[] = [];

  if (input.built !== null && input.built.package.manifest.id === id) {
    const previous = input.built.package.manifest.version;
    const order = compare(version, previous);
    if (order !== null && order < 0) {
      findings.push({
        status: 'below-built',
        refuses: true,
        detail: `manifest.version is ${version}, below the ${previous} already built in ${input.built.path}. `
          + 'If that number was a typo, fix it; if going back is really meant, build with the same-version override.',
      });
    } else if (order === 0 && contentFingerprint(pkg) !== contentFingerprint(input.built.package)) {
      findings.push({
        status: 'not-raised',
        refuses: true,
        detail: `This package changed since ${input.built.path} was built, and manifest.version is still ${version}. `
          + 'Raise it in plugin.ts (patch for a fix, minor for something new, major for a breaking change) and add '
          + 'the entry on top of VERSIONS.md: without a new version the change never reaches an organization that '
          + `already runs ${version}. Keep ${version} only if it was raised in this same change and was never `
          + 'imported anywhere — then build with the same-version override.',
      });
    }
  }

  if (input.changelog !== null) {
    const top = topChangelogVersion(input.changelog.text);
    if (top !== null && top !== version) {
      findings.push({
        status: 'changelog-behind',
        refuses: false,
        detail: `The top entry of ${input.changelog.path} is ${top}, and manifest.version is ${version}. `
          + `Add "#### [${version}] — YYYY-MM-DD" on top, with what a person using the extension will notice.`,
      });
    }
  }

  if (input.installed !== null) {
    const order = compare(version, input.installed.version);
    if (order !== null && order < 0) {
      findings.push({
        status: 'below-installed',
        refuses: false,
        detail: `${input.installed.office} runs ${input.installed.version} (per ${INSTALLED_CATALOG_FILE}), above `
          + `${version}. Importing this package there goes BACK a version.`,
      });
    }
  }

  return findings;
};

const readBuilt = (path: string): VersionGuardInput['built'] => {
  if (!existsSync(path)) return null;
  try {
    const parsed = parsePackage(readFileSync(path, 'utf8'));
    return parsed.ok ? { path, package: parsed.package } : null;
  } catch {
    return null;
  }
};

/**
 * O relatório a partir do disco. `outDir` é onde o build grava — o mesmo diretório é a linha de base,
 * porque é dele que sai o arquivo importado. Os caminhos voltam relativos a `root`, que é como o autor
 * os lê.
 */
export const versionReport = (
  pkg: MarketplacePlugin,
  entry: string,
  outDir: string,
  root: string,
): VersionFinding[] => {
  const shown = (path: string): string => relative(root, path) || path;
  const builtPath = join(outDir, `${pkg.manifest.id}.json`);
  const built = readBuilt(builtPath);
  const changelogPath = join(dirname(entry), 'VERSIONS.md');
  const snapshot = readInstalledCatalog(root).snapshot;
  const there = snapshot?.extensions.find((one) => one.id === pkg.manifest.id);

  return versionFindings(pkg, {
    built: built === null ? null : { ...built, path: shown(builtPath) },
    changelog: existsSync(changelogPath)
      ? { path: shown(changelogPath), text: readFileSync(changelogPath, 'utf8') }
      : null,
    installed: there === undefined || snapshot === null
      ? null
      : { version: there.version, office: snapshot.tenantName },
  });
};

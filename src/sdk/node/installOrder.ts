import { batchDependencyOrder, installCalls, INSTALL_BATCH_MAX_PACKAGES } from '../../domain/schema/plugin/installBatch';

/**
 * A ordem em que um CI manda os `dist/*.json` ao `install_extension` (#59) — offline, sem credencial
 * nenhuma, como todo o `microteia-plugin`.
 *
 * O servidor já ordena DENTRO de uma chamada; o que ele não pode fazer é ordenar entre chamadas, e uma
 * chamada leva no máximo `INSTALL_BATCH_MAX_PACKAGES` pacotes. Com mais que isso, o CI que corta a lista
 * por conta própria pode mandar a consumidora numa chamada anterior à da biblioteca — e ela é recusada.
 */

export interface BuiltPackageFile {
  path: string;
  content: string;
}

export interface OrderedPackage {
  path: string;
  id: string;
  version: string;
}

export type InstallOrder =
  | { ok: true; calls: OrderedPackage[][] }
  | { ok: false; problems: string[] };

interface Parsed extends OrderedPackage {
  dependencies: string[];
}

const parse = (file: BuiltPackageFile): Parsed | string => {
  let value: unknown;
  try {
    value = JSON.parse(file.content);
  } catch {
    return `${file.path} is not JSON.`;
  }
  const manifest = (value as { manifest?: { id?: unknown; version?: unknown; dependencies?: unknown } } | null)?.manifest;
  if (typeof manifest?.id !== 'string' || typeof manifest.version !== 'string') {
    return `${file.path} is not a built package (no manifest.id and manifest.version) - make it with microteia-plugin build.`;
  }
  const dependencies = typeof manifest.dependencies === 'object' && manifest.dependencies !== null
    ? Object.keys(manifest.dependencies)
    : [];
  return { path: file.path, id: manifest.id, version: manifest.version, dependencies };
};

export const installOrder = (
  files: readonly BuiltPackageFile[],
  max: number = INSTALL_BATCH_MAX_PACKAGES,
): InstallOrder => {
  const problems: string[] = [];
  const packages: Parsed[] = [];
  for (const file of files) {
    const parsed = parse(file);
    if (typeof parsed === 'string') {
      problems.push(parsed);
      continue;
    }
    // O servidor recusa o segundo com o mesmo id; avisar aqui evita descobrir isso no meio do pipeline.
    const twin = packages.find((one) => one.id === parsed.id);
    if (twin) problems.push(`${twin.path} and ${parsed.path} are both ${parsed.id} - keep one of them.`);
    else packages.push(parsed);
  }

  const { order, cyclic } = batchDependencyOrder(packages, (one) => one.id, (one) => one.dependencies);
  if (cyclic.length > 0) {
    problems.push(`${cyclic.map((one) => one.id).join(', ')} depend on each other - the platform refuses a dependency cycle.`);
  }
  if (problems.length > 0) return { ok: false, problems };

  return {
    ok: true,
    calls: installCalls(order.map(({ path, id, version }) => ({ path, id, version })), max),
  };
};

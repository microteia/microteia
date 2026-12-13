import type { BackendClaim } from '../kernel/backendShape.js';

/** Uma cópia instalada, na forma mínima que a decisão precisa: de que escritório ela é. */
export interface DecidedClaim extends BackendClaim {
  tenantId: string;
}

export interface ClaimDecisionInput<T extends DecidedClaim> {
  /** Todas as cópias ativas do projeto, a mais nova primeiro dentro de cada extensão. */
  claims: readonly T[];
  /** O que existe para ser deployado: o pacote do kernel mais as fontes da instalação. */
  deployable: ReadonlySet<string>;
  /** Nomes que nenhuma extensão pode reivindicar: os da plataforma e os comuns do escritório. */
  forbidden: ReadonlySet<string>;
  /** Donos de um portão aberto para o id de outra extensão. */
  misgatedOwners: ReadonlySet<string>;
  /** As extensões cuja fonte empacotada não subiu nesta execução. */
  held: ReadonlySet<string>;
}

export interface ClaimDecision<T extends DecidedClaim> {
  /** Recusadas por inteiro: o defeito é da DECLARAÇÃO da extensão, e vale para toda cópia dela. */
  refusedPlugins: Set<string>;
  /** Cópias que pedem um nome sem fonte — só elas ficam de fora, e não a extensão. */
  sourceless: T[];
  /** Toda cópia cujo pedido inteiro pode subir, de qualquer versão. */
  valid: T[];
  /**
   * Nome -> extensão, para o que uma cópia de fora pede e nenhuma cópia válida pede. Não sobe, e também
   * não vira órfão: a extensão continua instalada naquele escritório.
   */
  unresolved: Map<string, string>;
}

/** O nome que duas extensões reivindicam: ninguém sabe de quem ele é, e o `--prune` fica indecidível. */
export const disputedFunctions = (claims: readonly BackendClaim[]): Set<string> => {
  const owner = new Map<string, string>();
  const disputed = new Set<string>();
  for (const claim of claims) {
    for (const name of claim.backend.functions ?? []) {
      const previous = owner.get(name);
      if (previous !== undefined && previous !== claim.pluginId) disputed.add(name);
      owner.set(name, claim.pluginId);
    }
  }
  return disputed;
};

/**
 * Quais cópias sobem, decidido por CÓPIA e não por extensão (#144).
 *
 * A decisão por extensão supunha que toda cópia do projeto pede as mesmas functions. Com escritórios em
 * versões diferentes, a cópia antiga que pedia um nome que a nova abandonou recusava a extensão inteira,
 * e o backend da versão nova nunca subia até o último escritório atualizar.
 *
 * Por cópia e não por function, de propósito: uma versão sobe inteira ou não sobe, como antes. Num
 * projeto em que todo escritório está na mesma versão, o resultado é idêntico ao da decisão por extensão.
 *
 * O que continua recusando a extensão inteira é o defeito da declaração, não o de uma cópia: nome
 * disputado com outra extensão, nome da plataforma ou comum, portão com o id de outra, fonte retida.
 */
export const decideClaims = <T extends DecidedClaim>(input: ClaimDecisionInput<T>): ClaimDecision<T> => {
  const disputed = disputedFunctions(input.claims);
  const refusedPlugins = new Set<string>([...input.held, ...input.misgatedOwners]);
  for (const claim of input.claims) {
    if ((claim.backend.functions ?? []).some((name) => disputed.has(name) || input.forbidden.has(name))) {
      refusedPlugins.add(claim.pluginId);
    }
  }

  const sourceless: T[] = [];
  const valid: T[] = [];
  for (const claim of input.claims) {
    if (refusedPlugins.has(claim.pluginId)) continue;
    if ((claim.backend.functions ?? []).every((name) => input.deployable.has(name))) valid.push(claim);
    else sourceless.push(claim);
  }

  // O nome pedido também por uma cópia válida é DESEJADO, não "não resolvido": ele sobe por ela.
  const wanted = new Set(valid.flatMap((claim) => claim.backend.functions ?? []));
  const unresolved = new Map<string, string>();
  const accepted = new Set<T>(valid);
  for (const claim of input.claims) {
    if (accepted.has(claim)) continue;
    for (const name of claim.backend.functions ?? []) {
      if (!wanted.has(name)) unresolved.set(name, claim.pluginId);
    }
  }

  return { refusedPlugins, sourceless, valid, unresolved };
};

export interface VersionCount {
  version: string;
  organizations: number;
}

/** Um nome pedido por mais de uma versão da mesma extensão. */
export interface SharedAcrossVersions {
  pluginId: string;
  name: string;
  function: string;
  /** A mais nova primeiro, na ordem das cópias. */
  versions: VersionCount[];
}

const countByVersion = (claims: readonly DecidedClaim[]): VersionCount[] => {
  const counts = new Map<string, Set<string>>();
  for (const claim of claims) {
    const tenants = counts.get(claim.version) ?? new Set<string>();
    tenants.add(claim.tenantId);
    counts.set(claim.version, tenants);
  }
  return [...counts].map(([version, tenants]) => ({ version, organizations: tenants.size }));
};

/**
 * O nome que versões diferentes da mesma extensão pedem, e que vai rodar UM código só.
 *
 * A function é do projeto: o escritório numa versão anterior passa a rodar o código da que subiu, e a
 * cópia dele continua carimbada — nada o tira de uso, e nada avisava. Para uma correção é o que se quer;
 * para uma mudança incompatível, o escritório quebra em execução. Dizer é o que este relato faz: ele não
 * recusa, não muda a fila e não toca carimbo nenhum.
 *
 * Só conta o que pode subir: o nome sem fonte não roda código de versão nenhuma.
 */
export const sharedAcrossVersions = (
  claims: readonly DecidedClaim[],
  deployable: ReadonlySet<string>,
): SharedAcrossVersions[] => {
  const byFunction = new Map<string, { function: string; copies: DecidedClaim[] }>();
  for (const claim of claims) {
    for (const name of claim.backend.functions ?? []) {
      if (!deployable.has(name)) continue;
      const key = `${claim.pluginId}\n${name}`;
      const entry = byFunction.get(key) ?? { function: name, copies: [] };
      entry.copies.push(claim);
      byFunction.set(key, entry);
    }
  }

  return [...byFunction.values()].flatMap((entry): SharedAcrossVersions[] => {
    const versions = countByVersion(entry.copies);
    if (versions.length < 2) return [];
    const [newest] = entry.copies;
    return [{ pluginId: newest.pluginId, name: newest.name, function: entry.function, versions }];
  });
};

/** Uma linha por nome — o que o `provision` e o pedido de aprovação mostram. */
export const describeSharedAcrossVersions = (entry: SharedAcrossVersions): string =>
  `"${entry.function}" of ${entry.name}: claimed by `
  + entry.versions.map((item) => `${item.version} (${item.organizations} organization(s))`).join(', ');

/**
 * As outras versões de uma extensão que pedem algum nome desta — quem vai rodar o código que alguém está
 * prestes a aprovar sem estar na versão que o trouxe.
 */
export const otherVersionsSharing = (
  claim: DecidedClaim,
  claims: readonly DecidedClaim[],
): { version: string; organizations: number; functions: string[] }[] => {
  const own = new Set(claim.backend.functions ?? []);
  const others = claims.filter((entry) => entry.pluginId === claim.pluginId && entry.version !== claim.version);
  return countByVersion(others).flatMap((item) => {
    const functions = [...new Set(others
      .filter((entry) => entry.version === item.version)
      .flatMap((entry) => (entry.backend.functions ?? []).filter((name) => own.has(name))))];
    return functions.length === 0 ? [] : [{ ...item, functions }];
  });
};

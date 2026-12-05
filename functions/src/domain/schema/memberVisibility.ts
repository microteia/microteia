// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/schema/memberVisibility.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

/**
 * VISIBILIDADE POR REGISTRO — o membro que só lê o registro que o nomeia.
 *
 * O RBAC do produto responde por COLEÇÃO: quem tem `<coleção>.read` lê todos os registros dela. Há
 * caso em que isso é demais — a resposta sigilosa que só o servidor emissor lê, o atendimento
 * "atribuído a", o prontuário do paciente de um médico. A tela DECLARA:
 *
 *   memberVisibility: { userFields: ['emissor', 'responsavel'], bypassPermission?: 'x.supervise' }
 *
 * e um membro passa a ler um registro só quando o próprio uid está num desses campos (referência a
 * membro, simples ou `multi`), ou quando tem a permissão de supervisão. Sem `bypassPermission`, a
 * supervisão é a permissão DERIVADA `<coleção>.read-all`, que o catálogo oferece sozinho na tela de
 * Perfis. O dono do escritório e o `SYSTEM` leem tudo, pelas razões de `can()`.
 *
 * Vale em três pontas, todas lendo a declaração do documento `screenDefinitions/<coleção>`:
 *
 * 1. o `firestore.rules` (e o `storage.rules`, para os arquivos) recusa a leitura, a alteração e a
 *    exclusão do registro que não nomeia quem pede — é a garantia, e a única que alcança quem lê direto
 *    do banco;
 * 2. o front acrescenta o filtro à assinatura da coleção (`memberVisibilityClauses`), porque a regra
 *    não é filtro: uma consulta sem ele seria recusada INTEIRA;
 * 3. o servidor filtra nas portas que entregam o registro a uma PESSOA — agente (MCP), relatório,
 *    geração de documento —, pelo `RecordReader` que cada uma monta. A automação lê como o escritório.
 *
 * As funções daqui espelham a regra linha a linha, inclusive no que ela faz com a declaração
 * malformada: FECHA para quem não supervisiona.
 */

import type { SchemaContext } from './screenEntity';
import { isValidAccessPermissionId } from './access/permission';
import { deniedByPlan } from './access/planCeiling';

/**
 * O kernel a partir do qual `memberVisibility` é lido. Um kernel anterior DESCARTA a chave ao
 * materializar a tela, e o registro que a extensão quis restringir seria lido por todo membro com a
 * permissão da coleção, sem aviso. Por isso o pacote que a declara tem de exigir este kernel.
 */
export const MEMBER_VISIBILITY_SINCE_KERNEL = '2.75.0';

/**
 * O kernel a partir do qual `memberVisibility.inheritFrom` é lido (#66). Um kernel anterior não conhece
 * a herança: a declaração sem `userFields` cai em `fields-empty` e FECHA a tela para todos menos a
 * supervisão — falha segura, mas nada que o autor quis. O pacote que herda exige este kernel.
 */
export const MEMBER_VISIBILITY_INHERIT_SINCE_KERNEL = '2.153.0';

/**
 * O kernel a partir do qual a herança atravessa uma tela que também herda (#71) — `viaCollection`. Um
 * kernel anterior não segue a cadeia e fecha a tela para todos menos a supervisão.
 */
export const MEMBER_VISIBILITY_CHAIN_SINCE_KERNEL = '2.154.0';

/**
 * Quantos saltos uma cadeia de herança dá até a raiz. Três cobrem lançamento → lote → empresa e o
 * apontamento de horas da tarefa do projeto do cliente; o que passa disso é recusado no `check` e não
 * resolve no servidor — a regra custa o mesmo a qualquer profundidade, mas a propagação de uma mudança
 * de raiz desce um nível por vez.
 */
export const MEMBER_VISIBILITY_MAX_DEPTH = 3;

/**
 * O kernel a partir do qual `keys[].scope` e `autoValue.sequence.scope` aceitam `'root'` (#72). Um kernel
 * anterior lê a chave como do escritório inteiro e o número como um contador só — o CPF que a extensão
 * promete único por empresa seria recusado entre empresas, sem aviso.
 */
export const ROOT_SCOPE_SINCE_KERNEL = '2.155.0';

/**
 * O campo, em cada registro de uma tela que HERDA, com o id do registro raiz. Gravado uma vez, na
 * criação (e de novo só quando a referência à raiz muda), a partir do próprio registro — nunca de uma
 * sessão. A regra o usa para achar a raiz; é dela, e não do registro, a lista de quem lê.
 */
export const VISIBILITY_ROOT_FIELD = 'visibilityRoot';

/**
 * Quantas raízes uma consulta do cliente pede de uma vez (`visibilityRoot in [...]`). Medido em
 * produção (#61, fase 0): a consulta `in` aceita 20 documentos distintos lidos pela regra, contadas uma
 * vez as leituras de base e uma vez cada raiz. A regra de registro lê 5 antes da raiz (membro, escritório,
 * usuário, a tela e a tela da raiz) — caberiam 15. Dez deixa folga para a regra crescer sem que uma
 * lista quebre em produção calada: o emulador não cobra esse teto.
 */
export const VISIBILITY_ROOT_BATCH = 10;

/**
 * Os jobs que carimbam a raiz nos registros que já existiam quando a tela passou a herdar — um por
 * coleção (`tenants/{t}/visibility_root_jobs/{coleção}`). Só o servidor os lê e grava.
 */
export const VISIBILITY_ROOT_JOBS_COLLECTION = 'visibility_root_jobs';

/**
 * Quantos campos uma declaração nomeia. A linguagem das regras não tem laço, e a regra lê os campos
 * por POSIÇÃO — este é o número de posições que ela lê. Um quinto campo nunca seria consultado.
 */
export const MEMBER_VISIBILITY_MAX_FIELDS = 4;

/** A ação da permissão de supervisão derivada: `<coleção>.read-all`. */
export const READ_ALL_ACTION = 'read-all';

/** A entidade cujo id É o uid do membro — `tenants/{t}/members/{uid}`. */
export const MEMBER_REFERENCE_ENTITY = 'members';

/** O curinga do conjunto efetivo de quem não tem limite: o dono do escritório e o `SYSTEM`. */
const UNRESTRICTED = '*';

/** De onde a tela herda: o pai declarado (`parentFieldKey`) ou um campo de referência dela. */
export type MemberVisibilityInherit = 'parent' | { field: string };

export interface MemberVisibilitySpec {
  /** Campos de referência a membro (simples ou `multi`) que nomeiam quem lê. Até quatro. */
  userFields: string[];
  /** Quem lê todos. Ausente = a permissão derivada `<coleção>.read-all`. */
  bypassPermission?: string | null;
  /**
   * A tela é o CONTAINER de trabalho do escritório (#74): cada registro dela é um contexto que o membro
   * escolhe na barra do topo, e as telas que herdam dela passam a mostrar só o do contexto escolhido.
   * Só numa tela que nomeia os próprios membros, e uma por escritório. Não restringe nada sozinho — é
   * filtro de quem já vê, nunca permissão.
   */
  container?: boolean;
  /**
   * A tela HERDA a visibilidade de um registro raiz (#66): o membro lê o registro exatamente quando lê
   * a raiz dele. Exclui `userFields` e `bypassPermission` — quem lê e quem supervisiona são os da raiz.
   */
  inheritFrom?: MemberVisibilityInherit;
  /**
   * A herança RESOLVIDA na gravação da tela (`resolveVisibilityRoot`): o campo do registro que aponta a
   * raiz e a coleção dela. É o que a regra lê — ela não procura um campo na lista de campos, nem segue
   * `parentEntity`. Sem os dois, a herança não resolve, e a tela fecha.
   */
  rootField?: string;
  rootCollection?: string;
  /**
   * Na CADEIA (#71): a fonte imediata, quando ela também herda. O registro copia o `visibilityRoot` dela
   * em vez de usar a referência como raiz — `rootCollection` é sempre a raiz ÚLTIMA. Ausente, a
   * referência aponta a própria raiz.
   */
  viaCollection?: string;
}

/**
 * A declaração como o AUTOR a escreve: nomear os membros (`userFields`), ou herdar de uma raiz
 * (`inheritFrom`, sem `userFields`). A instalação a grava como `MemberVisibilitySpec`.
 */
export type MemberVisibilityDeclaration = Omit<MemberVisibilitySpec, 'userFields'> & { userFields?: string[] };

/**
 * A raiz de uma tela que herda: o campo do registro, a coleção da raiz ÚLTIMA e, na cadeia, a coleção da
 * fonte imediata de quem o carimbo é copiado.
 */
export interface MemberVisibilityRoot {
  field: string;
  collection: string;
  via?: string;
}

/**
 * A PESSOA a quem uma leitura do servidor é entregue: o uid e o conjunto EFETIVO de permissões dela
 * (`*` para o dono e o `SYSTEM`). Ausente numa leitura, quem lê é o próprio escritório — a automação.
 */
export interface RecordReader {
  uid: string;
  permissions: readonly string[];
  /**
   * O TETO de containers (#74): os registros da tela de container a que esta leitura se limita — o
   * acesso de agente preso a uma empresa, ou o parâmetro `container` de uma chamada. Ausente, nenhum
   * teto. Vale só onde quem governa é o container, e a supervisão da raiz NÃO o supera: o teto existe
   * para o token ver menos que o dono dele.
   */
  containers?: readonly string[];
}

/**
 * A restrição de uma assinatura do cliente: quem lê e a declaração que o restringe — ou, numa tela que
 * herda, as raízes que ele vê (`visibilityRoot in [...]`, em lotes de `VISIBILITY_ROOT_BATCH`).
 */
export type MemberVisibilityFilter =
  | { uid: string; spec: MemberVisibilitySpec }
  | { uid: string; roots: string[]; rootCollection: string };

export const isRootVisibilityFilter = (
  filter: MemberVisibilityFilter,
): filter is { uid: string; roots: string[]; rootCollection: string } => 'roots' in filter;

/** Um termo do filtro que a consulta do cliente acrescenta: um por campo e por forma de gravação. */
export interface MemberVisibilityClause {
  field: string;
  op: '==' | 'array-contains';
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const readAllPermissionId = (collection: string): string => `${collection}.${READ_ALL_ACTION}`;

/**
 * A declaração como a REGRA a enxerga. Ausente → `null` (sem restrição). Malformada → restrita a
 * ninguém além de quem supervisiona: um `userFields` que não é lista não nomeia membro nenhum, e só as
 * quatro primeiras posições contam, cada uma só se for texto. É exatamente o que a regra faz.
 */
const readInherit = (value: unknown): MemberVisibilityInherit | undefined => {
  if (value === 'parent') return 'parent';
  return isPlainObject(value) && typeof value.field === 'string' && value.field !== '' ? { field: value.field } : undefined;
};

const nonEmpty = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

export const readMemberVisibility = (value: unknown): MemberVisibilitySpec | null => {
  if (value === null || value === undefined) return null;
  if (!isPlainObject(value)) return { userFields: [] };
  // Herdar é decidido pelo que a REGRA lê — os dois campos resolvidos —, e também pela declaração: uma
  // herança declarada e ainda não resolvida não pode cair na leitura por `userFields` e abrir nada.
  const rootField = nonEmpty(value.rootField);
  const rootCollection = nonEmpty(value.rootCollection);
  const viaCollection = nonEmpty(value.viaCollection);
  const inheritFrom = readInherit(value.inheritFrom);
  if (rootField !== undefined || rootCollection !== undefined || value.inheritFrom !== undefined) {
    return {
      userFields: [],
      ...(inheritFrom ? { inheritFrom } : {}),
      ...(rootField ? { rootField } : {}),
      ...(rootCollection ? { rootCollection } : {}),
      ...(viaCollection ? { viaCollection } : {}),
    };
  }
  const fields = Array.isArray(value.userFields) ? value.userFields.slice(0, MEMBER_VISIBILITY_MAX_FIELDS) : [];
  const bypass = value.bypassPermission;
  return {
    userFields: fields.filter((field): field is string => typeof field === 'string'),
    ...(typeof bypass === 'string' ? { bypassPermission: bypass } : {}),
    ...(value.container === true ? { container: true } : {}),
  };
};

/**
 * O kernel a partir do qual `memberVisibility.container` é lido (#74). Num anterior a chave é ignorada:
 * nada quebra, só não há seletor — por isso o `check` só AVISA quem declara com um kernel mais velho.
 */
export const MEMBER_VISIBILITY_CONTAINER_SINCE_KERNEL = '2.156.0';

/**
 * A coleção que o escritório declarou como container de trabalho (#74), ou `null` — e então não há
 * seletor, e tudo funciona como antes. Havendo mais de uma (o que o `check` e o Form Design recusam),
 * vale a primeira em ordem de nome: uma escolha estável, e não a da última gravação.
 */
export const containerCollectionOf = (screens: Iterable<readonly [string, MemberVisibilitySpec | null | undefined]>): string | null => {
  const declared = [...screens]
    .filter(([, spec]) => !!spec && spec.container === true && !isInheritedVisibility(spec))
    .map(([collection]) => collection)
    .sort();
  return declared[0] ?? null;
};

/** A tela herda — resolvida ou não. Uma herança que não resolve FECHA: não lê por `userFields`. */
export const isInheritedVisibility = (spec: MemberVisibilitySpec | null | undefined): boolean =>
  !!spec && (spec.inheritFrom !== undefined || spec.rootField !== undefined || spec.rootCollection !== undefined);

/** A raiz de uma tela que herda, ou `null` quando ela não herda ou a herança não resolveu. */
export const visibilityRootOf = (spec: MemberVisibilitySpec | null | undefined): MemberVisibilityRoot | null =>
  spec?.rootField && spec.rootCollection
    ? { field: spec.rootField, collection: spec.rootCollection, ...(spec.viaCollection ? { via: spec.viaCollection } : {}) }
    : null;

/**
 * O campo pelo qual a tela aponta DIRETO a tela de container (#74) — o que o registro novo recebe
 * preenchido e a importação da lista grava em cada linha (#119). Na cadeia (o lançamento do lote) não há:
 * a referência é a fonte, e o container é só o carimbo que vem dela.
 */
export const directContainerField = (
  spec: MemberVisibilitySpec | null | undefined,
  containerCollection: string | null,
): string | null => {
  const root = visibilityRootOf(spec);
  return root && containerCollection && root.collection === containerCollection && !root.via ? root.field : null;
};

/** O que a resolução precisa saber de uma tela: os campos e o pai. */
export interface VisibilityScreenShape {
  fields: readonly { key: string; type?: unknown; refEntity?: unknown }[];
  parentEntity?: string | null;
  parentFieldKey?: string | null;
}

/**
 * A fonte IMEDIATA de uma herança: o campo do registro e a coleção que ele aponta. `'parent'` é o
 * `parentFieldKey`, apontando o `parentEntity` (ou o `refEntity` do campo, quando a tela não o diz);
 * `{ field }` é o campo de referência, apontando o `refEntity` dele.
 */
const immediateSource = (inherit: MemberVisibilityInherit | undefined, screen: VisibilityScreenShape): MemberVisibilityRoot | null => {
  if (!inherit) return null;
  const key = inherit === 'parent' ? nonEmpty(screen.parentFieldKey) : inherit.field;
  const field = key ? screen.fields.find((candidate) => candidate.key === key) : undefined;
  // No pai, vale o pai DECLARADO; o `refEntity` do campo só responde quando a tela não o diz (o schema
  // do servidor guarda o campo, não o `parentEntity`).
  const collection = inherit === 'parent'
    ? nonEmpty(screen.parentEntity) ?? nonEmpty(field?.refEntity)
    : nonEmpty(field?.refEntity);
  return key && field?.type === 'reference' && collection ? { field: key, collection } : null;
};

const withoutResolution = (value: Record<string, unknown>): Record<string, unknown> => {
  const { rootField: _field, rootCollection: _collection, viaCollection: _via, ...declared } = value;
  void _field;
  void _collection;
  void _via;
  return declared;
};

/**
 * Resolve a herança contra a PRÓPRIA tela — o salto imediato — e grava o campo e a coleção ao lado da
 * declaração: é o que a regra lê. A cadeia (a fonte que também herda) é resolvida pelo servidor, que vê
 * todas as telas (`resolveVisibilityChains`); até lá, a tela aponta uma raiz que herda, e fecha. Sem
 * como resolver, devolve a declaração sem os campos, e a tela fecha; o `check` recusa antes.
 */
export const resolveVisibilityRoot = <T>(value: T, screen: VisibilityScreenShape): T => {
  if (!isPlainObject(value) || value.inheritFrom === undefined) return value;
  const source = immediateSource(readInherit(value.inheritFrom), screen);
  return (source
    ? { ...withoutResolution(value), rootField: source.field, rootCollection: source.collection }
    : withoutResolution(value)) as T;
};

/** Uma tela para a resolução das cadeias: a coleção, a declaração lida e a forma. */
export interface VisibilityChainScreen extends VisibilityScreenShape {
  collection: string;
  spec: MemberVisibilitySpec | null;
}

/** O que uma cadeia resolve: o campo, a raiz última e, quando a fonte imediata também herda, ela. */
export interface ResolvedVisibilityRoot {
  rootField: string;
  rootCollection: string;
  viaCollection?: string;
}

/**
 * A herança de cada tela que herda, seguida até a raiz ÚLTIMA (#71). O primeiro salto dá o campo e a
 * fonte imediata; os seguintes só andam até achar quem não herda. `null` quando a cadeia não resolve:
 * campo que não existe, ciclo, ou mais de `MEMBER_VISIBILITY_MAX_DEPTH` saltos — e a tela fecha.
 */
export const resolveVisibilityChains = (
  screens: readonly VisibilityChainScreen[],
): Map<string, ResolvedVisibilityRoot | null> => {
  const byCollection = new Map(screens.map((screen) => [screen.collection, screen]));
  const resolved = new Map<string, ResolvedVisibilityRoot | null>();
  for (const screen of screens) {
    if (!isInheritedVisibility(screen.spec)) continue;
    const first = immediateSource(screen.spec?.inheritFrom, screen);
    if (!first) {
      resolved.set(screen.collection, null);
      continue;
    }
    const visited = new Set([screen.collection]);
    let current = first.collection;
    let hops = 1;
    let ok = true;
    while (isInheritedVisibility(byCollection.get(current)?.spec ?? null)) {
      const next = byCollection.get(current);
      const step = next ? immediateSource(next.spec?.inheritFrom, next) : null;
      hops += 1;
      if (!step || visited.has(current) || hops > MEMBER_VISIBILITY_MAX_DEPTH) {
        ok = false;
        break;
      }
      visited.add(current);
      current = step.collection;
    }
    resolved.set(screen.collection, ok
      ? { rootField: first.field, rootCollection: current, ...(current !== first.collection ? { viaCollection: first.collection } : {}) }
      : null);
  }
  return resolved;
};

/** A declaração gravada com a resolução da cadeia no lugar da que estava — ou sem ela, se não resolve. */
export const withResolvedChain = (
  value: Record<string, unknown>,
  resolved: ResolvedVisibilityRoot | null,
): Record<string, unknown> => (resolved ? { ...withoutResolution(value), ...resolved } : withoutResolution(value));

/** A permissão que lê todos: a declarada, ou a derivada da coleção. */
export const memberVisibilityBypass = (spec: MemberVisibilitySpec, collection: string): string =>
  spec.bypassPermission ?? readAllPermissionId(collection);

/** A declaração não nomeia permissão de supervisão — o catálogo deriva `<coleção>.read-all`. */
export const derivesReadAllPermission = (value: unknown): boolean => {
  const spec = readMemberVisibility(value);
  // Quem herda é supervisionado pela supervisão da RAIZ: uma `<coleção>.read-all` aqui seria uma
  // segunda permissão dizendo a mesma coisa.
  return spec !== null && !isInheritedVisibility(spec) && spec.bypassPermission === undefined;
};

/** Quem lê todos os registros da coleção, sem precisar ser nomeado. */
export const readerSeesAll = (
  spec: MemberVisibilitySpec,
  collection: string,
  permissions: readonly string[],
): boolean => {
  const bypass = memberVisibilityBypass(spec, collection);
  return !deniedByPlan(permissions, bypass) && (permissions.includes(UNRESTRICTED) || permissions.includes(bypass));
};

/**
 * O registro nomeia o membro num dos campos: o uid gravado no campo simples, ou contido no `multi`.
 * Só no campo de PRIMEIRO nível, como a regra lê (`data.get(campo)`).
 */
export const recordNamesMember = (
  record: Record<string, unknown>,
  spec: MemberVisibilitySpec,
  uid: string,
): boolean =>
  uid !== '' && spec.userFields.some((field) => {
    const value = record[field];
    return value === uid || (Array.isArray(value) && value.includes(uid));
  });

/**
 * A resposta inteira: sem declaração, sem pessoa (a automação) ou com a supervisão, lê; do contrário,
 * só o registro que a nomeia.
 */
export const readerSeesRecord = (
  spec: MemberVisibilitySpec | null,
  collection: string,
  reader: RecordReader | null | undefined,
  record: Record<string, unknown>,
): boolean =>
  spec === null
  || !reader
  || readerSeesAll(spec, collection, reader.permissions)
  || recordNamesMember(record, spec, reader.uid);

/** A declaração da coleção no schema — a do documento que a regra lê (`withRuleDeclarations`). */
export const resolveMemberVisibility = (ctx: SchemaContext, collection: string): MemberVisibilitySpec | null =>
  ctx.screens.get(collection)?.memberVisibility ?? null;

/** A declaração de uma coleção, por quem tiver o schema — o `SchemaContext`, ou as telas do cliente. */
export type MemberVisibilityLookup = (collection: string) => MemberVisibilitySpec | null;

export const visibilityLookupOf = (ctx: SchemaContext): MemberVisibilityLookup =>
  (collection) => resolveMemberVisibility(ctx, collection);

/** A declaração que FECHA: não nomeia ninguém, e só o curinga a supera. */
const CLOSED: MemberVisibilitySpec = { userFields: [] };

/**
 * Quem decide a leitura de uma coleção: a declaração dela, ou — numa tela que herda — a da RAIZ, com a
 * coleção da raiz (a da supervisão derivada) e o campo do registro que aponta a raiz. `null` quando
 * ninguém restringe: a tela não declara, ou herda de uma raiz que não restringe — ler a raiz é ler o
 * registro.
 *
 * O que não resolve FECHA, como na regra: herança sem raiz resolvida, ou raiz que também herda (as
 * cadeias são da fase 2 da #61) — só o curinga, o dono e o `SYSTEM`, passa.
 */
export interface GoverningVisibility {
  spec: MemberVisibilitySpec;
  collection: string;
  root: MemberVisibilityRoot | null;
}

export const governingVisibility = (lookup: MemberVisibilityLookup, collection: string): GoverningVisibility | null => {
  const spec = lookup(collection);
  if (spec === null) return null;
  if (!isInheritedVisibility(spec)) return { spec, collection, root: null };
  const root = visibilityRootOf(spec);
  if (!root) return { spec: CLOSED, collection, root: null };
  const rootSpec = lookup(root.collection);
  if (rootSpec === null) return null;
  return { spec: isInheritedVisibility(rootSpec) ? CLOSED : rootSpec, collection: root.collection, root };
};

/** A permissão que lê todos os registros da coleção — a da raiz, numa tela que herda. `null` sem restrição. */
export const governingBypass = (lookup: MemberVisibilityLookup, collection: string): string | null => {
  const governing = governingVisibility(lookup, collection);
  return governing ? memberVisibilityBypass(governing.spec, governing.collection) : null;
};

/** O leitor lê a coleção inteira: ninguém restringe, ou ele supervisiona quem restringe. */
export const readerSeesWholeCollection = (
  lookup: MemberVisibilityLookup,
  collection: string,
  reader: RecordReader | null | undefined,
): boolean => {
  const governing = governingVisibility(lookup, collection);
  return governing === null || !reader
    || (containerCeilingOf(governing, reader) === null && readerSeesAll(governing.spec, governing.collection, reader.permissions));
};

/** O teto de containers que vale para esta leitura: o do leitor, onde quem governa é o container. */
export const containerCeilingOf = (
  governing: GoverningVisibility | null,
  reader: RecordReader | null | undefined,
): readonly string[] | null =>
  governing && reader?.containers && governing.spec.container === true ? reader.containers : null;

/** Lê os registros raiz de uma coleção, pelo id — o ausente volta `null` ou fora do mapa. */
export type VisibilityRootLoader = (
  collection: string,
  ids: readonly string[],
) => Promise<Map<string, Record<string, unknown> | null>>;

const rootIdOf = (record: Record<string, unknown>): string | null => {
  const value = record[VISIBILITY_ROOT_FIELD];
  return typeof value === 'string' && value !== '' ? value : null;
};

/**
 * A resposta inteira para vários registros da mesma coleção, lendo cada raiz UMA vez. É a pergunta da
 * regra: sem restrição, sem pessoa (a automação) ou com a supervisão, lê; numa tela que nomeia, o
 * registro que nomeia; numa que herda, o registro cuja raiz existe e nomeia — o registro sem raiz
 * carimbada (o backfill ainda não passou) fica fechado.
 */
export const readerSeesRecords = async (
  lookup: MemberVisibilityLookup,
  collection: string,
  reader: RecordReader | null | undefined,
  records: readonly Record<string, unknown>[],
  loadRoots: VisibilityRootLoader,
  ids?: readonly (string | undefined)[],
): Promise<boolean[]> => {
  const governing = governingVisibility(lookup, collection);
  if (governing === null || !reader) return records.map(() => true);
  const ceiling = containerCeilingOf(governing, reader);
  const seesAll = readerSeesAll(governing.spec, governing.collection, reader.permissions);
  if (!governing.root) {
    // A própria tela de container: o teto é pelo id do registro — sem o id, fecha.
    return records.map((record, index) => (seesAll || recordNamesMember(record, governing.spec, reader.uid))
      && (ceiling === null || (ids?.[index] !== undefined && ceiling.includes(ids[index] as string))));
  }
  const withinCeiling = (record: Record<string, unknown>): boolean => {
    const id = rootIdOf(record);
    return ceiling === null || (id !== null && ceiling.includes(id));
  };
  if (seesAll) return records.map(withinCeiling);
  const rootIds = [...new Set(records.map(rootIdOf).filter((id): id is string => id !== null))];
  const roots = rootIds.length > 0 ? await loadRoots(governing.collection, rootIds) : new Map<string, Record<string, unknown> | null>();
  return records.map((record) => {
    const id = rootIdOf(record);
    const root = id === null ? null : roots.get(id) ?? null;
    return root !== null && recordNamesMember(root, governing.spec, reader.uid) && withinCeiling(record);
  });
};

export const readerSeesRecordThrough = async (
  lookup: MemberVisibilityLookup,
  collection: string,
  reader: RecordReader | null | undefined,
  record: Record<string, unknown>,
  loadRoots: VisibilityRootLoader,
  id?: string,
): Promise<boolean> => (await readerSeesRecords(lookup, collection, reader, [record], loadRoots, [id]))[0];

/**
 * O leitor estreitado a UM container (o parâmetro `container` de uma chamada do agente, #74). Dentro do
 * teto que ele já tem, ou `null` quando o container pedido está fora dele — a chamada responde como
 * se o container não existisse.
 */
export const narrowReaderToContainer = (reader: RecordReader, container: string): RecordReader | null =>
  reader.containers && !reader.containers.includes(container) ? null : { ...reader, containers: [container] };

/**
 * O filtro da assinatura do cliente para este leitor, ou `null` quando ele lê a coleção inteira. Numa
 * tela que herda, as raízes que ele vê — o cliente as conhece pela assinatura da coleção raiz, que já
 * chega filtrada pela regra dela. `rootsOf` devolve `null` enquanto a raiz não carregou.
 */
export const visibilityFilterFor = (
  lookup: MemberVisibilityLookup,
  collection: string,
  reader: RecordReader | null | undefined,
  rootsOf: (rootCollection: string) => readonly string[] | null,
): MemberVisibilityFilter | null => {
  const governing = governingVisibility(lookup, collection);
  if (governing === null || !reader || readerSeesAll(governing.spec, governing.collection, reader.permissions)) return null;
  if (!governing.root) return { uid: reader.uid, spec: governing.spec };
  const roots = [...(rootsOf(governing.collection) ?? [])].sort();
  return { uid: reader.uid, roots, rootCollection: governing.collection };
};

/** A coleção raiz de que uma coleção depende para filtrar — o cliente a assina junto. */
export const visibilityRootCollection = (lookup: MemberVisibilityLookup, collection: string): string | null =>
  visibilityRootOf(lookup(collection))?.collection ?? null;

/** Uma raiz: a coleção raiz e o registro dela. */
export interface VisibilityRootScope {
  collection: string;
  id: string;
}

/**
 * O filtro de uma assinatura levado à raiz de UM registro aberto (#75). Só muda o filtro de raízes que
 * a deixa de fora — o container de trabalho estreitou a outra raiz —; o que já a alcança (a carteira
 * inteira, ou quem lê a coleção toda) segue como está. Não é permissão: a regra continua decidindo se a
 * pessoa vê aquela raiz.
 */
export const narrowFilterToRoot = (
  filter: MemberVisibilityFilter | null,
  scope: VisibilityRootScope | null | undefined,
): MemberVisibilityFilter | null =>
  filter && scope && isRootVisibilityFilter(filter) && filter.rootCollection === scope.collection && !filter.roots.includes(scope.id)
    ? { uid: filter.uid, roots: [scope.id], rootCollection: scope.collection }
    : filter;

/**
 * A raiz em que um registro GRAVADO mora: ele mesmo, numa tela que não herda; o carimbo, numa que herda.
 * `null` enquanto o carimbo não chegou — quem pergunta segue o container de trabalho, como antes.
 */
export const recordRootScope = (
  lookup: MemberVisibilityLookup,
  collection: string,
  record: { id: string } | null | undefined,
): VisibilityRootScope | null => {
  if (!record) return null;
  const spec = lookup(collection);
  if (!isInheritedVisibility(spec)) return { collection, id: record.id };
  const root = visibilityRootOf(spec);
  const stamp = (record as Record<string, unknown>)[VISIBILITY_ROOT_FIELD];
  return root && typeof stamp === 'string' && stamp !== '' ? { collection: root.collection, id: stamp } : null;
};

/**
 * A raiz que a gravação do formulário vai carimbar, sobre os valores EM EDIÇÃO — a conta de
 * `deriveVisibilityRoot`, com a fonte da cadeia procurada entre os registros já conhecidos. É contra ela
 * que a integridade de mesma raiz confere no servidor, e por isso é ela que escolhe as opções.
 */
export const formRootScope = (
  lookup: MemberVisibilityLookup,
  collection: string,
  values: Record<string, unknown>,
  sourceRootOf: (collection: string, id: string) => string | null,
): VisibilityRootScope | null => {
  const root = visibilityRootOf(lookup(collection));
  const reference = root ? values[root.field] : undefined;
  if (!root || typeof reference !== 'string' || reference === '') return null;
  const id = root.via ? sourceRootOf(root.via, reference) : reference;
  return id ? { collection: root.collection, id } : null;
};

/** O `visibilityRoot` já carimbado na fonte imediata de uma cadeia — `null` se ela não existe ou não o tem. */
export type VisibilitySourceRootLoader = (collection: string, id: string) => Promise<string | null>;

/**
 * A raiz de uma gravação, sobre o registro COMPLETO (o gravado mesclado com o que muda). `undefined`
 * quando a tela não herda — nada a carimbar —, e `null` quando ela herda e a raiz não se deriva: sem a
 * referência, ou, na cadeia, com uma fonte que não tem raiz. É a gravação que se recusa.
 *
 * Direta, a raiz É a referência. Na cadeia (#71), é o `visibilityRoot` da fonte imediata: a entrada do
 * lote leva a empresa do lote.
 */
export const deriveVisibilityRoot = async (
  spec: MemberVisibilitySpec | null | undefined,
  merged: Record<string, unknown>,
  loadSourceRoot: VisibilitySourceRootLoader,
): Promise<string | null | undefined> => {
  if (!isInheritedVisibility(spec)) return undefined;
  const root = visibilityRootOf(spec);
  const reference = root ? merged[root.field] : undefined;
  if (!root || typeof reference !== 'string' || reference === '') return null;
  if (!root.via) return reference;
  return loadSourceRoot(root.via, reference);
};

/** A referência à fonte (o campo da raiz) é tocada pela gravação — o carimbo tem de ser refeito. */
export const touchesVisibilitySource = (spec: MemberVisibilitySpec | null | undefined, data: Record<string, unknown>): boolean => {
  const root = visibilityRootOf(spec);
  return root !== null && root.field in data;
};

/** Um campo de referência a conferir na integridade de mesma raiz. */
export interface SameRootReference {
  field: string;
  collection: string;
}

/**
 * Os campos que têm de apontar para DENTRO da mesma raiz (#71): referência a uma coleção que herda da
 * MESMA raiz última que esta. A referência à fonte não entra — o carimbo sai dela. Referência à própria
 * raiz também não: apontar outra empresa (uma transferência entre empresas) é dado legítimo.
 *
 * A referência à PRÓPRIA coleção entra (#105): a conta-mãe, a tarefa-mãe, a categoria-mãe. A árvore que
 * mora dentro de uma raiz era ligada a outra por todo caminho que não fosse o formulário — o filtro de
 * opções só esconde, e a importação, a automação e o agente gravam o id direto.
 */
export const sameRootReferences = (
  lookup: MemberVisibilityLookup,
  collection: string,
  fields: readonly { key: string; type?: unknown; refEntity?: unknown }[],
): SameRootReference[] => {
  const own = visibilityRootOf(lookup(collection));
  if (!own) return [];
  return fields.flatMap((field) => {
    const target = typeof field.refEntity === 'string' ? field.refEntity : '';
    // A referência é reconhecida pelo `refEntity`, e não pelo tipo: a entidade resolvida (`resolveEntity`)
    // já entrega o tipo normalizado do valor gravado, e a referência ali é `string`.
    if (field.key === own.field || target === '') return [];
    const targetRoot = visibilityRootOf(lookup(target));
    return targetRoot && targetRoot.collection === own.collection ? [{ field: field.key, collection: target }] : [];
  });
};

/** O `visibilityRoot` de vários registros de uma coleção — o ausente (ou invisível) fora do mapa ou `null`. */
export type VisibilityRootsLoader = (collection: string, ids: readonly string[]) => Promise<Map<string, string | null>>;

const referenceIds = (value: unknown): string[] =>
  typeof value === 'string' ? (value === '' ? [] : [value])
    : Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item !== '') : [];

/**
 * O primeiro campo cuja referência sai da raiz do registro — ou `null`. Só os campos que a gravação TOCA:
 * o que já estava gravado não é reavaliado a cada alteração. O apontado que não se lê (de uma raiz que
 * quem grava não vê, ou que não existe) conta como de fora: não há como provar que é da mesma raiz.
 *
 * O registro que aponta para SI mesmo (`self`, numa autorreferência) não é conferido: o carimbo lido
 * seria o de antes da gravação, e mudar a empresa dele seria recusado por apontar a empresa antiga.
 */
export const crossRootReference = async (
  references: readonly SameRootReference[],
  data: Record<string, unknown>,
  root: string,
  loadRoots: VisibilityRootsLoader,
  self?: { collection: string; id: string },
): Promise<string | null> => {
  for (const reference of references) {
    if (!(reference.field in data)) continue;
    const ids = referenceIds(data[reference.field])
      .filter((id) => !(self && reference.collection === self.collection && id === self.id));
    if (ids.length === 0) continue;
    const roots = await loadRoots(reference.collection, ids);
    if (ids.some((id) => roots.get(id) !== root)) return reference.field;
  }
  return null;
};

/** As raízes em lotes do tamanho que uma consulta do cliente pede. */
export const visibilityRootBatches = (roots: readonly string[]): string[][] => {
  const batches: string[][] = [];
  for (let index = 0; index < roots.length; index += VISIBILITY_ROOT_BATCH) {
    batches.push(roots.slice(index, index + VISIBILITY_ROOT_BATCH));
  }
  return batches;
};

/**
 * Os termos do filtro, um `==` e um `array-contains` por campo.
 *
 * Os dois, e não o que o campo declara hoje: um campo que passou de simples a `multi` no Form Design
 * guarda texto nos registros antigos e lista nos novos, e a consulta precisa achar os dois. Cada termo
 * é uma disjunção do `or()`, e cada disjunção é provada por um termo da regra — o `==` pelo campo
 * simples, o `array-contains` pelo `hasAny` do `multi`. Nenhum pede índice composto.
 */
export const memberVisibilityClauses = (spec: MemberVisibilitySpec): MemberVisibilityClause[] =>
  spec.userFields.flatMap((field) => [
    { field, op: '==' as const },
    { field, op: 'array-contains' as const },
  ]);

/** O campo pode nomear um membro: referência à entidade cujo id é o uid. */
export const isMemberReferenceField = (field: { type?: unknown; refEntity?: unknown }): boolean =>
  field.type === 'reference' && field.refEntity === MEMBER_REFERENCE_ENTITY;

export type MemberVisibilityIssueCode =
  | 'shape'
  | 'fields-empty'
  | 'fields-too-many'
  | 'field-duplicate'
  | 'field-unknown'
  | 'field-not-member'
  | 'bypass-invalid'
  | 'inherit-shape'
  | 'inherit-with-fields'
  | 'inherit-field-unknown'
  | 'inherit-field-not-reference'
  | 'inherit-field-multi'
  | 'inherit-parent-missing'
  | 'inherit-target'
  | 'inherit-chain'
  | 'container-inherits';

export interface MemberVisibilityIssue {
  code: MemberVisibilityIssueCode;
  /** O campo ou a permissão de que o defeito fala, quando ele fala de um. */
  subject?: string;
}

/**
 * Os defeitos de uma declaração contra os campos da tela — o que o `check` do pacote e o Form Design
 * cobram antes de gravar. Vazio = válida.
 */
/**
 * Os defeitos de uma herança contra a própria tela. Não confere a RAIZ — ela pode morar em outro pacote;
 * o `check` do pacote confere a que está nele.
 */
const inheritIssues = (
  value: Record<string, unknown>,
  fields: readonly { key: string; type?: unknown; refEntity?: unknown; multi?: unknown }[],
  screen: { parentEntity?: string | null; parentFieldKey?: string | null },
): MemberVisibilityIssue[] => {
  const issues: MemberVisibilityIssue[] = [];
  // O container é um contexto de quem já é NOMEADO nele: a tela que herda não nomeia ninguém.
  if (value.container === true) issues.push({ code: 'container-inherits' });
  const declaredFields = Array.isArray(value.userFields) ? value.userFields : [];
  if (declaredFields.length > 0 || (value.bypassPermission !== undefined && value.bypassPermission !== null)) {
    issues.push({ code: 'inherit-with-fields' });
  }
  const inherit = readInherit(value.inheritFrom);
  if (!inherit) return [...issues, { code: 'inherit-shape' }];
  if (inherit === 'parent') {
    if (!nonEmpty(screen.parentEntity) || !nonEmpty(screen.parentFieldKey)) issues.push({ code: 'inherit-parent-missing' });
    return issues;
  }
  const field = fields.find((candidate) => candidate.key === inherit.field);
  if (!field) issues.push({ code: 'inherit-field-unknown', subject: inherit.field });
  else if (field.type !== 'reference' || !nonEmpty(field.refEntity)) issues.push({ code: 'inherit-field-not-reference', subject: inherit.field });
  else if (field.multi === true) issues.push({ code: 'inherit-field-multi', subject: inherit.field });
  return issues;
};

export const memberVisibilityIssues = (
  value: unknown,
  fields: readonly { key: string; type?: unknown; refEntity?: unknown; multi?: unknown }[],
  screen: { parentEntity?: string | null; parentFieldKey?: string | null } = {},
): MemberVisibilityIssue[] => {
  if (isPlainObject(value) && value.inheritFrom !== undefined) return inheritIssues(value, fields, screen);
  if (!isPlainObject(value) || !Array.isArray(value.userFields)) return [{ code: 'shape' }];
  const issues: MemberVisibilityIssue[] = [];
  const declared = value.userFields;
  if (declared.length === 0) issues.push({ code: 'fields-empty' });
  if (declared.length > MEMBER_VISIBILITY_MAX_FIELDS) issues.push({ code: 'fields-too-many' });

  const byKey = new Map(fields.map((field) => [field.key, field]));
  const seen = new Set<string>();
  for (const key of declared) {
    if (typeof key !== 'string' || key.trim() === '') {
      issues.push({ code: 'shape' });
      continue;
    }
    if (seen.has(key)) issues.push({ code: 'field-duplicate', subject: key });
    seen.add(key);
    const field = byKey.get(key);
    if (!field) issues.push({ code: 'field-unknown', subject: key });
    else if (!isMemberReferenceField(field)) issues.push({ code: 'field-not-member', subject: key });
  }

  const bypass = value.bypassPermission;
  if (bypass !== undefined && bypass !== null && (typeof bypass !== 'string' || !isValidAccessPermissionId(bypass))) {
    issues.push({ code: 'bypass-invalid', subject: typeof bypass === 'string' ? bypass : '' });
  }
  return issues;
};

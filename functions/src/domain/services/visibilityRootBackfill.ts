import type { SchemaContext } from '../schema/pathResolver';
import {
  resolveVisibilityChains,
  VISIBILITY_ROOT_FIELD,
  visibilityRootOf,
  withResolvedChain,
  type MemberVisibilityRoot,
  type ResolvedVisibilityRoot,
} from '../schema/memberVisibility';

/**
 * A raiz da visibilidade herdada (`visibilityRoot`, #66 e #71) mantida pelo servidor, em três peças:
 *
 * 1. A RESOLUÇÃO das cadeias. A instalação resolve só o salto imediato; quem vê todas as telas é o
 *    servidor, que segue a cadeia até a raiz última e grava `rootCollection`/`viaCollection` na tela.
 *    Toda gravação de tela confere — a declaração do meio da cadeia pode mudar depois.
 * 2. O BACKFILL: os registros que já existiam quando a tela passou a herdar (ou mudou de onde herda).
 *    Um job por coleção, com a assinatura da herança; uma rodada é uma página.
 * 3. A PROPAGAÇÃO: o registro cuja raiz mudou (movido, ou carimbado agora pelo backfill) leva junto quem
 *    herda ATRAVÉS dele. Um job por registro-fonte, descendo uma coleção dependente por vez; cada
 *    carimbo gravado num dependente dispara a propagação do nível seguinte.
 *
 * Todo carimbo é contabilidade (`isBookkeepingWrite`): nem `.saved`, nem auditoria, nem janela de edição.
 */

export const VISIBILITY_ROOT_ROUND_SIZE = 200;

/** Parado há mais que isto, a conferência o acorda — uma rodada que caiu sem gravar o avanço. */
export const VISIBILITY_ROOT_STALL_MS = 15 * 60_000;

export interface VisibilityRootBackfillJob {
  kind: 'backfill';
  signature: string;
  status: 'running' | 'done';
  cursor: string | null;
  round: number;
  touchedAt: number;
  processed: number;
  written: number;
}

export interface VisibilityRootPropagationScan {
  collection: string;
  field: string;
}

export interface VisibilityRootPropagationJob {
  kind: 'propagate';
  sourceCollection: string;
  sourceId: string;
  scans: VisibilityRootPropagationScan[];
  scanIndex: number;
  status: 'running';
  cursor: string | null;
  round: number;
  touchedAt: number;
}

export type VisibilityRootJob = VisibilityRootBackfillJob | VisibilityRootPropagationJob;

export interface VisibilityRootRecord {
  id: string;
  data: Record<string, unknown>;
  /** A versão lida: a gravação só vale sobre ela, para não desfazer o que mudou no meio. */
  version: string;
}

export interface IVisibilityRootRepository {
  scanPage(tenantId: string, collection: string, afterId: string | null, limit: number): Promise<VisibilityRootRecord[]>;
  /** Os registros cuja referência `field` aponta `value`, em ordem de id. */
  scanByReference(tenantId: string, collection: string, field: string, value: string, afterId: string | null, limit: number): Promise<VisibilityRootRecord[]>;
  /** O `visibilityRoot` gravado em cada id — o ausente fica `null`. */
  storedRoots(tenantId: string, collection: string, ids: readonly string[]): Promise<Map<string, string | null>>;
  /** Grava (ou apaga, com `null`) o carimbo. `false` quando o registro mudou ou sumiu depois da leitura. */
  writeRoot(tenantId: string, collection: string, record: VisibilityRootRecord, value: string | null): Promise<boolean>;
  /** Regrava a declaração da tela da coleção com a cadeia resolvida. */
  writeScreenVisibility(tenantId: string, collection: string, value: Record<string, unknown>): Promise<void>;
  getJob(tenantId: string, jobId: string): Promise<VisibilityRootJob | null>;
  listJobs(tenantId: string): Promise<Map<string, VisibilityRootJob>>;
  /** Transação: `mutate` devolve o novo estado, `'delete'` para apagar, ou `null` para não gravar nada. */
  updateJob(
    tenantId: string,
    jobId: string,
    mutate: (current: VisibilityRootJob | null) => VisibilityRootJob | 'delete' | null,
  ): Promise<VisibilityRootJob | null>;
}

export interface VisibilityRootDeps {
  repository: IVisibilityRootRepository;
  /** Do cache — para a gravação de um registro, que roda em toda escrita. */
  schemaContext: (tenantId: string) => Promise<SchemaContext>;
  /** Relido — para a conferência e as rodadas, que comparam a declaração de agora. */
  freshSchemaContext: (tenantId: string) => Promise<SchemaContext>;
  now: () => number;
  logger: { warn: (message: string) => void };
}

const rootOf = (data: Record<string, unknown> | null | undefined): string | null => {
  const value = data?.[VISIBILITY_ROOT_FIELD];
  return typeof value === 'string' && value !== '' ? value : null;
};

const referenceOf = (data: Record<string, unknown>, field: string): string | null => {
  const value = data[field];
  return typeof value === 'string' && value !== '' ? value : null;
};

/** As coleções que herdam, com a herança como a tela a guarda AGORA. */
const inheritingCollections = (ctx: SchemaContext): { collection: string; root: MemberVisibilityRoot }[] =>
  [...ctx.screens.entries()].flatMap(([collection, screen]) => {
    const root = visibilityRootOf(screen.memberVisibility ?? null);
    return root ? [{ collection, root }] : [];
  });

const signatureOf = (root: MemberVisibilityRoot): string => `${root.field}>${root.collection}${root.via ? `<${root.via}` : ''}`;

const sameResolution = (root: MemberVisibilityRoot | null, resolved: ResolvedVisibilityRoot | null): boolean =>
  (root === null && resolved === null)
  || (root !== null && resolved !== null
    && root.field === resolved.rootField && root.collection === resolved.rootCollection && (root.via ?? null) === (resolved.viaCollection ?? null));

const propagationJobId = (collection: string, id: string): string => `p:${collection}:${id}`;

const stalled = (job: VisibilityRootJob, now: number): boolean => job.status === 'running' && now - job.touchedAt > VISIBILITY_ROOT_STALL_MS;

/** As coleções que herdam ATRAVÉS de `collection` — as que copiam o carimbo dela. */
const dependentsOf = (ctx: SchemaContext, collection: string): VisibilityRootPropagationScan[] =>
  inheritingCollections(ctx)
    .filter((entry) => entry.root.via === collection)
    .map((entry) => ({ collection: entry.collection, field: entry.root.field }));

/**
 * A conferência, a cada gravação de tela. Primeiro a RESOLUÇÃO: a tela cuja cadeia mudou é regravada, e
 * a regravação dispara esta conferência de novo — é nela que a passada da tela começa, com a herança já
 * gravada. Depois, a passada de toda coleção cuja herança não é a que o job carimbou, e o despertar dos
 * jobs parados. Devolve quantas coisas mexeu.
 */
export const reconcileVisibilityRoots = async (tenantId: string, deps: VisibilityRootDeps): Promise<number> => {
  const ctx = await deps.freshSchemaContext(tenantId);
  const now = deps.now();
  let changed = 0;

  const resolutions = resolveVisibilityChains([...ctx.screens.entries()].map(([collection, screen]) => ({
    collection,
    spec: screen.memberVisibility ?? null,
    fields: screen.fields,
    parentFieldKey: screen.parentFieldKey ?? null,
  })));
  const rewritten = new Set<string>();
  for (const [collection, resolved] of resolutions) {
    const spec = ctx.screens.get(collection)?.memberVisibility ?? null;
    if (!spec || sameResolution(visibilityRootOf(spec), resolved)) continue;
    await deps.repository.writeScreenVisibility(tenantId, collection, withResolvedChain({ ...spec }, resolved));
    rewritten.add(collection);
    changed += 1;
  }

  const jobs = await deps.repository.listJobs(tenantId);
  for (const { collection, root } of inheritingCollections(ctx)) {
    if (rewritten.has(collection)) continue;
    const signature = signatureOf(root);
    const job = jobs.get(collection);
    if (job?.kind === 'backfill' && job.signature === signature && !stalled(job, now)) continue;
    const updated = await deps.repository.updateJob(tenantId, collection, (current) => {
      if (!current || current.kind !== 'backfill' || current.signature !== signature) {
        return { kind: 'backfill', signature, status: 'running', cursor: null, round: 0, touchedAt: now, processed: 0, written: 0 };
      }
      return stalled(current, now) ? { ...current, touchedAt: now } : null;
    });
    if (updated) changed += 1;
  }

  for (const [jobId, job] of jobs) {
    if (job.kind !== 'propagate' || !stalled(job, now)) continue;
    const updated = await deps.repository.updateJob(tenantId, jobId, (current) =>
      current && stalled(current, now) ? { ...current, touchedAt: now } : null);
    if (updated) changed += 1;
  }
  return changed;
};

/**
 * Uma gravação de registro: se o carimbo dele mudou, quem herda através dele precisa do novo. Roda em
 * TODA gravação, inclusive na de contabilidade — é o carimbo gravado pelo backfill que desce a cadeia.
 * O caso comum (carimbo igual) compara dois valores e sai, sem ler nada.
 */
export const propagateVisibilityRootOnWrite = async (
  tenantId: string,
  collection: string,
  recordId: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  deps: VisibilityRootDeps,
): Promise<boolean> => {
  if (!after || rootOf(before) === rootOf(after)) return false;
  const scans = dependentsOf(await deps.schemaContext(tenantId), collection);
  if (scans.length === 0) return false;
  const now = deps.now();
  // Uma mudança no meio de outra recomeça do zero: a raiz que vale é a desta gravação.
  await deps.repository.updateJob(tenantId, propagationJobId(collection, recordId), () => ({
    kind: 'propagate', sourceCollection: collection, sourceId: recordId, scans, scanIndex: 0, status: 'running', cursor: null, round: 0, touchedAt: now,
  }));
  return true;
};

/** Carimba uma página: o que diverge do esperado. Devolve quantos gravou. */
const stampPage = async (
  tenantId: string,
  collection: string,
  page: VisibilityRootRecord[],
  expectedOf: (record: VisibilityRootRecord) => string | null,
  deps: VisibilityRootDeps,
): Promise<number> => {
  let written = 0;
  for (const record of page) {
    const expected = expectedOf(record);
    if (rootOf(record.data) === expected) continue;
    try {
      if (await deps.repository.writeRoot(tenantId, collection, record, expected)) written += 1;
    } catch (error) {
      deps.logger.warn(`${tenantId}/${collection}/${record.id}: ${(error as Error).message}`);
    }
  }
  return written;
};

const runBackfillRound = async (tenantId: string, collection: string, job: VisibilityRootBackfillJob, deps: VisibilityRootDeps): Promise<void> => {
  const ctx = await deps.freshSchemaContext(tenantId);
  const current = inheritingCollections(ctx).find((entry) => entry.collection === collection);
  // A declaração mudou (ou saiu) depois que a passada começou: a conferência que a mudança dispara
  // recomeça com a assinatura nova — seguir aqui carimbaria pela regra que já não vale.
  if (!current || signatureOf(current.root) !== job.signature) return;
  const { root } = current;

  const page = await deps.repository.scanPage(tenantId, collection, job.cursor, VISIBILITY_ROOT_ROUND_SIZE);
  // Na cadeia, o esperado é o carimbo da FONTE — lido uma vez por página. A fonte ainda sem carimbo dá
  // `null`, e o dependente é acertado quando ela for carimbada (a propagação).
  const sources = root.via
    ? await deps.repository.storedRoots(tenantId, root.via, [...new Set(page.map((record) => referenceOf(record.data, root.field)).filter((id): id is string => id !== null))])
    : null;
  const written = await stampPage(tenantId, collection, page, (record) => {
    const reference = referenceOf(record.data, root.field);
    if (reference === null) return null;
    return sources ? sources.get(reference) ?? null : reference;
  }, deps);

  await deps.repository.updateJob(tenantId, collection, (latest) => {
    if (!latest || latest.kind !== 'backfill' || latest.status !== 'running' || latest.round !== job.round || latest.signature !== job.signature) return null;
    const exhausted = page.length < VISIBILITY_ROOT_ROUND_SIZE;
    return {
      ...latest,
      status: exhausted ? 'done' : 'running',
      cursor: exhausted ? latest.cursor : page.at(-1)?.id ?? latest.cursor,
      round: latest.round + 1,
      touchedAt: deps.now(),
      processed: latest.processed + page.length,
      written: latest.written + written,
    };
  });
};

const runPropagationRound = async (tenantId: string, jobId: string, job: VisibilityRootPropagationJob, deps: VisibilityRootDeps): Promise<void> => {
  const scan = job.scans[job.scanIndex];
  const sourceRoot = scan
    ? (await deps.repository.storedRoots(tenantId, job.sourceCollection, [job.sourceId])).get(job.sourceId) ?? null
    : null;
  const page = scan
    ? await deps.repository.scanByReference(tenantId, scan.collection, scan.field, job.sourceId, job.cursor, VISIBILITY_ROOT_ROUND_SIZE)
    : [];
  if (scan) await stampPage(tenantId, scan.collection, page, () => sourceRoot, deps);

  await deps.repository.updateJob(tenantId, jobId, (latest) => {
    if (!latest || latest.kind !== 'propagate' || latest.round !== job.round) return null;
    const exhausted = page.length < VISIBILITY_ROOT_ROUND_SIZE;
    const scanIndex = exhausted ? latest.scanIndex + 1 : latest.scanIndex;
    if (scanIndex >= latest.scans.length) return 'delete';
    return { ...latest, scanIndex, cursor: exhausted ? null : page.at(-1)?.id ?? latest.cursor, round: latest.round + 1, touchedAt: deps.now() };
  });
};

/**
 * Uma rodada de um job. Só vale sobre a rodada que o evento trouxe — uma entrega repetida reprocessa a
 * mesma página (é idempotente) e perde o avanço.
 */
export const runVisibilityRootRound = async (
  tenantId: string,
  jobId: string,
  eventRound: number,
  deps: VisibilityRootDeps,
): Promise<void> => {
  const job = await deps.repository.getJob(tenantId, jobId);
  if (!job || job.status !== 'running' || job.round !== eventRound) return;
  if (job.kind === 'propagate') await runPropagationRound(tenantId, jobId, job, deps);
  else await runBackfillRound(tenantId, jobId, job, deps);
};

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const count = (value: unknown): number => (typeof value === 'number' ? value : 0);

export const readVisibilityRootJob = (data: Record<string, unknown>): VisibilityRootJob => (data.kind === 'propagate'
  ? {
    kind: 'propagate',
    sourceCollection: text(data.sourceCollection),
    sourceId: text(data.sourceId),
    scans: Array.isArray(data.scans)
      ? data.scans.flatMap((scan) => (scan && typeof scan === 'object'
        ? [{ collection: text((scan as Record<string, unknown>).collection), field: text((scan as Record<string, unknown>).field) }]
        : []))
      : [],
    scanIndex: count(data.scanIndex),
    status: 'running',
    cursor: typeof data.cursor === 'string' ? data.cursor : null,
    round: count(data.round),
    touchedAt: count(data.touchedAt),
  }
  : {
    kind: 'backfill',
    signature: text(data.signature),
    status: data.status === 'done' ? 'done' : 'running',
    cursor: typeof data.cursor === 'string' ? data.cursor : null,
    round: count(data.round),
    touchedAt: count(data.touchedAt),
    processed: count(data.processed),
    written: count(data.written),
  });

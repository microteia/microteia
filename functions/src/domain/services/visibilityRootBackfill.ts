import type { SchemaContext } from '../schema/pathResolver';
import { VISIBILITY_ROOT_FIELD, resolveMemberVisibility, visibilityRootOf } from '../schema/memberVisibility';

/**
 * O carimbo da raiz (`visibilityRoot`, #66) nos registros que JÁ existiam quando a tela passou a herdar
 * a visibilidade. O registro novo nasce carimbado — pelo formulário e por `runWorkflowUpsert` —; o
 * antigo, até este job passar, fica fechado para quem não supervisiona a raiz. É falha segura, e o job
 * é o que a encerra.
 *
 * Um job por coleção, com a assinatura da herança (campo e coleção da raiz): mudar a declaração
 * recomeça a passada. Uma rodada é uma página; a gravação do avanço acorda a seguinte.
 */

export const VISIBILITY_ROOT_ROUND_SIZE = 200;

/** Parado há mais que isto, a conferência o acorda — uma rodada que caiu sem gravar o avanço. */
export const VISIBILITY_ROOT_STALL_MS = 15 * 60_000;

export interface VisibilityRootJob {
  signature: string;
  status: 'running' | 'done';
  cursor: string | null;
  round: number;
  touchedAt: number;
  processed: number;
  written: number;
}

export interface VisibilityRootRecord {
  id: string;
  data: Record<string, unknown>;
  /** A versão lida: a gravação só vale sobre ela, para não desfazer o que mudou no meio. */
  version: string;
}

export interface IVisibilityRootRepository {
  scanPage(tenantId: string, collection: string, afterId: string | null, limit: number): Promise<VisibilityRootRecord[]>;
  /** Grava (ou apaga, com `null`) o carimbo. `false` quando o registro mudou ou sumiu depois da leitura. */
  writeRoot(tenantId: string, collection: string, record: VisibilityRootRecord, value: string | null): Promise<boolean>;
  getJob(tenantId: string, collection: string): Promise<VisibilityRootJob | null>;
  listJobs(tenantId: string): Promise<Map<string, VisibilityRootJob>>;
  /** Transação: `mutate` devolve o novo estado, ou `null` para não gravar nada. */
  updateJob(
    tenantId: string,
    collection: string,
    mutate: (current: VisibilityRootJob | null) => VisibilityRootJob | null,
  ): Promise<VisibilityRootJob | null>;
}

export interface VisibilityRootDeps {
  repository: IVisibilityRootRepository;
  /** Relido, e não do cache: a assinatura comparada tem de ser a declaração de agora. */
  freshSchemaContext: (tenantId: string) => Promise<SchemaContext>;
  now: () => number;
  logger: { warn: (message: string) => void };
}

/** As coleções que herdam, com a assinatura da herança resolvida. */
const inheritingCollections = (ctx: SchemaContext): { collection: string; field: string; signature: string }[] =>
  [...ctx.screens.keys()].flatMap((collection) => {
    const root = visibilityRootOf(resolveMemberVisibility(ctx, collection));
    return root ? [{ collection, field: root.field, signature: `${root.field}>${root.collection}` }] : [];
  });

const startJob = (signature: string, now: number): VisibilityRootJob =>
  ({ signature, status: 'running', cursor: null, round: 0, touchedAt: now, processed: 0, written: 0 });

const stalled = (job: VisibilityRootJob, now: number): boolean =>
  job.status === 'running' && now - job.touchedAt > VISIBILITY_ROOT_STALL_MS;

/** O carimbo que o registro deveria ter: o valor da referência à raiz, ou nenhum. */
export const expectedVisibilityRoot = (data: Record<string, unknown>, field: string): string | null => {
  const value = data[field];
  return typeof value === 'string' && value !== '' ? value : null;
};

/**
 * A conferência: põe em marcha a passada de toda coleção cuja herança não é a que o job carimbou, e
 * acorda o job parado. Roda a cada gravação de tela. Devolve quantos jobs mexeu.
 */
export const reconcileVisibilityRoots = async (tenantId: string, deps: VisibilityRootDeps): Promise<number> => {
  const ctx = await deps.freshSchemaContext(tenantId);
  const jobs = await deps.repository.listJobs(tenantId);
  const now = deps.now();
  let changed = 0;
  for (const { collection, signature } of inheritingCollections(ctx)) {
    const job = jobs.get(collection);
    if (job && job.signature === signature && !stalled(job, now)) continue;
    const updated = await deps.repository.updateJob(tenantId, collection, (current) => {
      if (!current || current.signature !== signature) return startJob(signature, now);
      return stalled(current, now) ? { ...current, touchedAt: now } : null;
    });
    if (updated) changed += 1;
  }
  return changed;
};

/**
 * Uma rodada: uma página da coleção, carimbando o que diverge, e o avanço. Só vale sobre a rodada que o
 * evento trouxe — uma entrega repetida reprocessa a mesma página (é idempotente) e perde o avanço.
 */
export const runVisibilityRootRound = async (
  tenantId: string,
  collection: string,
  eventRound: number,
  deps: VisibilityRootDeps,
): Promise<void> => {
  const job = await deps.repository.getJob(tenantId, collection);
  if (!job || job.status !== 'running' || job.round !== eventRound) return;

  const ctx = await deps.freshSchemaContext(tenantId);
  const current = inheritingCollections(ctx).find((entry) => entry.collection === collection);
  // A declaração mudou (ou saiu) depois que a passada começou: a conferência que a mudança dispara
  // recomeça com a assinatura nova — seguir aqui carimbaria pela regra que já não vale.
  if (!current || current.signature !== job.signature) return;

  const page = await deps.repository.scanPage(tenantId, collection, job.cursor, VISIBILITY_ROOT_ROUND_SIZE);
  let written = 0;
  for (const record of page) {
    const expected = expectedVisibilityRoot(record.data, current.field);
    const stored = record.data[VISIBILITY_ROOT_FIELD] ?? null;
    if (stored === expected) continue;
    try {
      if (await deps.repository.writeRoot(tenantId, collection, record, expected)) written += 1;
    } catch (error) {
      deps.logger.warn(`${tenantId}/${collection}/${record.id}: ${(error as Error).message}`);
    }
  }

  await deps.repository.updateJob(tenantId, collection, (latest) => {
    if (!latest || latest.status !== 'running' || latest.round !== job.round || latest.signature !== job.signature) return null;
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

export const readVisibilityRootJob = (data: Record<string, unknown>): VisibilityRootJob => ({
  signature: typeof data.signature === 'string' ? data.signature : '',
  status: data.status === 'done' ? 'done' : 'running',
  cursor: typeof data.cursor === 'string' ? data.cursor : null,
  round: typeof data.round === 'number' ? data.round : 0,
  touchedAt: typeof data.touchedAt === 'number' ? data.touchedAt : 0,
  processed: typeof data.processed === 'number' ? data.processed : 0,
  written: typeof data.written === 'number' ? data.written : 0,
});

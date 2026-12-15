import type { Firestore } from 'firebase-admin/firestore';

/**
 * O carimbo que diz aos caches de cada instância que a declaração mudou (#58).
 *
 * O cache vive na memória de uma instância, e a gravação da tela acontece em outra — no navegador, no
 * pacote, no MCP, no Console. Sem um sinal comum, a instância quente seguia até cinco minutos com a
 * tela de antes: o filho gravado nessa janela não recalculava o agregado do pai, e o agente recusava a
 * coleção que acabara de nascer. O número sobe a cada gravação de tela (por gatilho, a única porta por
 * onde todos os caminhos passam) e custa ao cache uma leitura de documento para conferir.
 *
 * Mora em `settings`, coleção reservada: nenhum gatilho de registro reage a ela, e a regra não deixa o
 * cliente gravar este documento.
 */
export const SCHEMA_REVISION_FIELD = 'revision';

/** O índice derivado, no MESMO documento: carimbo e índice chegam juntos, numa leitura só (`schemaIndex.ts`). */
export const SCHEMA_INDEX_FIELD = 'index';

export const revisionOf = (value: unknown): number | null => (typeof value === 'number' ? value : null);

export const schemaRevisionPath = (tenantId: string): string => `tenants/${tenantId}/settings/schema_revision`;

/**
 * O teto da cópia em memória. Continua valendo porque nem tudo o que os caches leem move o carimbo: as
 * etiquetas e as portas restritas ainda esperam por ele. Telas (#58), extensões instaladas (#59) e listas
 * (#150) movem.
 */
export const SCHEMA_CACHE_TTL_MS = 5 * 60_000;

/**
 * De quanto em quanto tempo a instância confere o carimbo. É a janela em que uma tela recém gravada
 * ainda pode passar despercebida — somada à demora do gatilho —, ao preço de uma leitura de documento
 * por escritório nesse intervalo.
 */
export const SCHEMA_REVISION_CHECK_MS = 5_000;

/** O documento do carimbo como a instância o leu antes de carregar, entregue a quem carrega. */
export interface SchemaStamp {
  revision: number | null;
  /** O índice derivado gravado ao lado do carimbo (#150), cru: quem o usa é que confere se ele vale. */
  index: unknown;
  /** Pediram a declaração FRESCA (`invalidate`): nada derivado serve, só as coleções. */
  fresh: boolean;
}

interface Entry<T> {
  value: T;
  /** O carimbo lido ANTES do valor; `null` enquanto nenhuma tela foi gravada depois do #58. */
  revision: number | null;
  loadedAt: number;
  checkedAt: number;
  /** A ordem em que a leitura COMEÇOU nesta instância — a que começou depois nunca é sobrescrita pela de antes. */
  sequence: number;
}

/**
 * A leitura em andamento serve a quem leu o carimbo `wanted` se começou com o MESMO número ou um maior:
 * o carimbo só sobe, e a leitura começa depois de lido o dela. Sem carimbo (`null`), qualquer uma serve —
 * nenhuma tela foi gravada desde a atualização, ou a gravação é mais nova que o pedido.
 */
const covers = (started: number | null, wanted: number | null): boolean =>
  wanted === null || (started !== null && started >= wanted);

interface Pending<T> {
  revision: number | null;
  generation: number;
  promise: Promise<T>;
}

/**
 * Uma cópia por escritório do que deriva da declaração, conferida contra o carimbo. Uma classe só para
 * os caches que dependem dela — telas, permissões e extensões instaladas: a ordem das leituras abaixo
 * é o que impede a cópia velha de ficar marcada como atual, e duas implementações dela divergiriam na
 * primeira correção.
 *
 * Uma leitura por escritório de cada vez (#108). A instância atende até 80 eventos juntos; partindo a
 * frio, cada um fazia a SUA leitura de todas as telas e de cada pacote instalado, e uma rajada de 100
 * registros derrubava a instância de 256 MiB — com ela a auditoria, a publicação do evento de automação e
 * a busca daqueles registros. Quem chega durante uma leitura que cobre o carimbo dele espera por ela.
 * Quem pediu a declaração fresca (`invalidate`) nunca aproveita a que começou antes do pedido, e a
 * leitura de antes do pedido não volta a ser guardada.
 */
export class RevisionedTenantCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly pending = new Map<string, Pending<T>>();
  private readonly generations = new Map<string, number>();
  /** Os escritórios cuja próxima leitura tem de vir das coleções. Sai daqui quando ela termina bem. */
  private readonly invalidated = new Set<string>();
  private sequence = 0;
  private readonly db: Firestore;
  private readonly load: (tenantId: string, stamp: SchemaStamp) => Promise<T>;
  private readonly ttlMs: number;
  private readonly checkMs: number;

  constructor(
    db: Firestore,
    load: (tenantId: string, stamp: SchemaStamp) => Promise<T>,
    ttlMs = SCHEMA_CACHE_TTL_MS,
    checkMs = SCHEMA_REVISION_CHECK_MS,
  ) {
    this.db = db;
    this.load = load;
    this.ttlMs = ttlMs;
    this.checkMs = checkMs;
  }

  async get(tenantId: string): Promise<T> {
    const cached = this.entries.get(tenantId);
    const alive = cached !== undefined && Date.now() - cached.loadedAt < this.ttlMs;
    if (alive && Date.now() - cached.checkedAt < this.checkMs) return cached.value;

    // O carimbo vem ANTES do valor, nunca junto: lido em paralelo, ele poderia já trazer o número novo
    // enquanto a consulta das telas devolvia a versão de antes — e a cópia velha ficaria marcada como
    // atual. Na ordem, o pior caso é o inverso: uma releitura a mais.
    const stamp = await this.readStamp(tenantId);
    if (alive && stamp.revision === cached.revision) {
      this.entries.set(tenantId, { ...cached, checkedAt: Date.now() });
      return cached.value;
    }

    return this.loadShared(tenantId, stamp);
  }

  invalidate(tenantId: string): void {
    this.entries.delete(tenantId);
    this.pending.delete(tenantId);
    this.invalidated.add(tenantId);
    this.generations.set(tenantId, this.generationOf(tenantId) + 1);
  }

  private generationOf(tenantId: string): number {
    return this.generations.get(tenantId) ?? 0;
  }

  private loadShared(tenantId: string, { revision, index }: Omit<SchemaStamp, 'fresh'>): Promise<T> {
    const generation = this.generationOf(tenantId);
    const inFlight = this.pending.get(tenantId);
    if (inFlight && inFlight.generation === generation && covers(inFlight.revision, revision)) return inFlight.promise;

    const sequence = ++this.sequence;
    const promise = this.load(tenantId, { revision, index, fresh: this.invalidated.has(tenantId) })
      .then((value) => {
        const current = this.entries.get(tenantId);
        if (this.generationOf(tenantId) === generation) this.invalidated.delete(tenantId);
        if (this.generationOf(tenantId) === generation && (!current || current.sequence < sequence)) {
          const loadedAt = Date.now();
          this.entries.set(tenantId, { value, revision, loadedAt, checkedAt: loadedAt, sequence });
        }
        return value;
      })
      .finally(() => {
        if (this.pending.get(tenantId)?.promise === promise) this.pending.delete(tenantId);
      });
    this.pending.set(tenantId, { revision, generation, promise });
    return promise;
  }

  private async readStamp(tenantId: string): Promise<Omit<SchemaStamp, 'fresh'>> {
    const snapshot = await this.db.doc(schemaRevisionPath(tenantId)).get();
    if (!snapshot.exists) return { revision: null, index: undefined };
    return { revision: revisionOf(snapshot.get(SCHEMA_REVISION_FIELD)), index: snapshot.get(SCHEMA_INDEX_FIELD) };
  }
}

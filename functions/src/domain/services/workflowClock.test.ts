import { describe, it, expect } from 'vitest';
import {
  DATE_REACHED_PAGE_SIZE,
  SUSPENDED_RESUME_POSTPONE_MS,
  dateReachedOnSave,
  runWorkflowClockRound,
  syncWorkflowClockEntry,
  workflowClockGiveUpText,
} from './workflowClock';
import type { WorkflowClockDeps, WorkflowClockGiveUp } from './workflowClock';
import type {
  ClaimedEvent,
  DateReachedClockEntry,
  IWorkflowClockRepository,
  ResumeClockEntry,
  WorkflowClockEntry,
} from '../repositories/IWorkflowClockRepository';
import type { WorkflowDefinition, WorkflowEvent } from '../entities/Workflow';
import type { WorkflowClockAttempt } from '../schema/workflowClock';
import { clockOccurrenceEventId } from '../schema/workflowClock';
import { OPERATIONAL_SIGNAL_FIELD } from './operationalSignals';

const key = (tenantId: string, definitionId: string): string => `${tenantId}/${definitionId}`;

interface FakeRecord {
  id: string;
  dueDate: Date;
}

const makeDeps = (now: string, officeTimeZone = 'America/Sao_Paulo') => {
  const entries = new Map<string, WorkflowClockEntry>();
  const fired: { entry: WorkflowClockEntry; payload: Record<string, unknown>; next: Date | null }[] = [];
  const firedOccurrences = new Set<string>();
  const marks = new Set<string>();
  const published: ClaimedEvent[] = [];
  const records: FakeRecord[] = [];
  const deactivated = new Set<string>();
  const leases: { definitionId: string; until: Date; attempt: WorkflowClockAttempt }[] = [];
  const clock = { now: new Date(now) };
  const dateFields = new Map<string, { collection: string; fields: string[] }>([
    ['prazo', { collection: 'prazos', fields: ['dueDate'] }],
  ]);

  const repository: IWorkflowClockRepository = {
    find: async (tenantId, definitionId) => entries.get(key(tenantId, definitionId)) ?? null,
    save: async (entry) => {
      entries.set(key(entry.tenantId, entry.kind === 'resume' ? `resume_${entry.executionId}` : entry.definitionId), entry);
    },
    remove: async (tenantId, definitionId) => {
      entries.delete(key(tenantId, definitionId));
    },
    due: async (at, limit) =>
      [...entries.values()]
        .filter((entry) => entry.nextRunAt.getTime() <= at.getTime())
        .sort((a, b) => a.nextRunAt.getTime() - b.nextRunAt.getTime())
        .slice(0, limit),
    fire: async (entry, payload, next, lastRun) => {
      const occurrence = `${entry.definitionId}@${lastRun.scheduledFor.getTime()}`;
      const stored = entries.get(key(entry.tenantId, entry.definitionId));
      if (!stored || stored.nextRunAt.getTime() !== entry.nextRunAt.getTime() || firedOccurrences.has(occurrence)) return 'stale';
      firedOccurrences.add(occurrence);
      fired.push({ entry, payload, next });
      if (next) entries.set(key(entry.tenantId, entry.definitionId), { ...stored, nextRunAt: next, timeZone: entry.timeZone, lastRun, attempt: null });
      else entries.delete(key(entry.tenantId, entry.definitionId));
      return 'fired';
    },
    claim: async (entry) => {
      const id = `resume_${entry.executionId}`;
      const stored = entries.get(key(entry.tenantId, id));
      if (!stored || stored.nextRunAt.getTime() !== entry.nextRunAt.getTime()) return 'stale';
      entries.delete(key(entry.tenantId, id));
      return 'fired';
    },
    annotateResume: async (entry, outputs) => {
      const id = `resume_${entry.executionId}`;
      const stored = entries.get(key(entry.tenantId, id));
      if (!stored || stored.kind !== 'resume' || stored.nextRunAt.getTime() !== entry.nextRunAt.getTime() || stored.decided) {
        return 'stale';
      }
      entries.set(key(entry.tenantId, id), { ...stored, outputs, decided: true });
      return 'fired';
    },
    waitingFor: async (tenantId, eventName, recordId, limit) => [...entries.values()]
      .filter((entry): entry is ResumeClockEntry => entry.kind === 'resume' && entry.tenantId === tenantId
        && entry.wait?.eventName === eventName && entry.wait.recordId === recordId)
      .slice(0, limit),
    advance: async (entry, patch) => {
      const stored = entries.get(key(entry.tenantId, entry.definitionId));
      if (!stored || stored.nextRunAt.getTime() !== entry.nextRunAt.getTime()) return 'stale';
      const next = {
        ...stored,
        nextRunAt: patch.nextRunAt,
        timeZone: patch.timeZone,
        ...(patch.lastRun !== undefined ? { lastRun: patch.lastRun } : {}),
        attempt: null,
      } as WorkflowClockEntry;
      if (next.kind === 'dateReached') {
        if (patch.cursorDay !== undefined) next.cursorDay = patch.cursorDay;
        if (patch.page !== undefined) next.page = patch.page;
      }
      entries.set(key(entry.tenantId, entry.definitionId), next);
      return 'fired';
    },
    lease: async (entry, until, attempt) => {
      leases.push({ definitionId: entry.definitionId, until, attempt });
      const stored = entries.get(key(entry.tenantId, entry.definitionId));
      if (!stored || stored.nextRunAt.getTime() !== entry.nextRunAt.getTime()) return 'stale';
      entries.set(key(entry.tenantId, entry.definitionId), { ...stored, nextRunAt: until, attempt } as WorkflowClockEntry);
      return 'fired';
    },
    recordFailure: async (entry, failure) => {
      const stored = entries.get(key(entry.tenantId, entry.definitionId));
      if (!stored || stored.kind === 'resume' || !stored.attempt || stored.nextRunAt.getTime() !== entry.nextRunAt.getTime()) return;
      entries.set(key(entry.tenantId, entry.definitionId), { ...stored, attempt: { ...stored.attempt, lastFailure: failure } });
    },
    recordsInRange: async (_tenantId, _collection, _field, from, to, after, limit) =>
      records
        .filter((record) => record.dueDate >= from && record.dueDate < to)
        .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.id.localeCompare(b.id))
        .filter((record) => !after
          || record.dueDate.getTime() > after.value.getTime()
          || (record.dueDate.getTime() === after.value.getTime() && record.id > after.id))
        .slice(0, limit)
        .map((record) => ({ id: record.id, value: record.dueDate, data: { dueDate: record.dueDate } })),
    claimAndPublish: async (_tenantId, markId, _expiresAt, event) => {
      if (marks.has(markId)) return false;
      marks.add(markId);
      published.push(event);
      return true;
    },
  };

  const deps: WorkflowClockDeps = {
    repository,
    officeTimeZone: async () => officeTimeZone,
    deactivatedPluginIds: async () => deactivated,
    resolveDateField: async (_tenantId, prefix, field) => {
      const known = dateFields.get(prefix);
      return known && known.fields.includes(field) ? { collection: known.collection } : null;
    },
    now: () => clock.now,
    logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
  };
  return { deps, entries, fired, clock, marks, published, records, deactivated, leases };
};

const scheduled = (cron: string, extra: Record<string, unknown> = {}) => ({
  enabled: true,
  eventName: 'schedule',
  schedule: { cron, ...extra },
});

const dated = (offset: string, at = '08:00', extra: Record<string, unknown> = {}) => ({
  enabled: true,
  eventName: 'prazo.dateReached',
  dateReached: { field: 'dueDate', offset, at },
  ...extra,
});

/** Um DIA gravado como o formulário grava: meio-dia em UTC. */
const day = (value: string): Date => new Date(`${value}T12:00:00Z`);

describe('syncWorkflowClockEntry — horário', () => {
  it('cria a entrada com o próximo disparo no fuso do escritório', async () => {
    const { deps, entries } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);
    const entry = entries.get('t1/wf');
    expect(entry?.nextRunAt.toISOString()).toBe('2026-10-13T11:00:00.000Z');
    expect(entry?.timeZone).toBe('America/Sao_Paulo');
    expect(entry?.declaredTimeZone).toBeNull();
  });

  it('o fuso declarado sobrescreve o do escritório', async () => {
    const { deps, entries } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *', { timeZone: 'UTC' }), deps);
    expect(entries.get('t1/wf')?.nextRunAt.toISOString()).toBe('2026-10-13T08:00:00.000Z');
  });

  it('regravar sem mudar o horário não mexe no próximo disparo', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);
    clock.now = new Date('2026-10-13T10:59:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);
    expect(entries.get('t1/wf')?.nextRunAt.toISOString()).toBe('2026-10-13T11:00:00.000Z');
  });

  it('apaga a entrada quando a automação é desligada, apagada, muda de gatilho ou fica inválida', async () => {
    for (const after of [
      null,
      { ...scheduled('0 8 * * *'), enabled: false },
      { ...scheduled('0 8 * * *'), eventName: 'medico.saved' },
      scheduled('*/5 * * * *'),
      scheduled('não é cron'),
    ]) {
      const { deps, entries } = makeDeps('2026-10-12T12:00:00Z');
      await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);
      await syncWorkflowClockEntry('t1', 'wf', after, deps);
      expect(entries.has('t1/wf')).toBe(false);
    }
  });
});

describe('runWorkflowClockRound — horário', () => {
  it('dispara o que venceu, com o payload do momento, e agenda o seguinte', async () => {
    const { deps, fired, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);
    await syncWorkflowClockEntry('t2', 'other', scheduled('0 9 * * *'), deps);

    clock.now = new Date('2026-10-13T11:02:00Z');
    const result = await runWorkflowClockRound(deps);

    expect(result).toMatchObject({ fired: 1, stale: 0, failed: 0, saturated: false });
    expect(fired[0].payload).toEqual({ scheduledFor: new Date('2026-10-13T11:00:00Z'), firedAt: clock.now });
    expect(entries.get('t1/wf')?.nextRunAt.toISOString()).toBe('2026-10-14T11:00:00.000Z');
    expect(entries.get('t2/other')?.nextRunAt.toISOString()).toBe('2026-10-13T12:00:00.000Z');
  });

  it('relógio parado dispara a ocorrência atrasada UMA vez, e segue do agora', async () => {
    const { deps, fired, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);

    clock.now = new Date('2026-10-16T15:00:00Z');
    await runWorkflowClockRound(deps);
    await runWorkflowClockRound(deps);

    expect(fired).toHaveLength(1);
    expect(entries.get('t1/wf')?.nextRunAt.toISOString()).toBe('2026-10-17T11:00:00.000Z');
  });

  it('a troca de fuso do escritório vale a partir do disparo seguinte', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);
    deps.officeTimeZone = async () => 'UTC';

    clock.now = new Date('2026-10-13T11:00:00Z');
    await runWorkflowClockRound(deps);
    expect(entries.get('t1/wf')?.nextRunAt.toISOString()).toBe('2026-10-14T08:00:00.000Z');
    expect(entries.get('t1/wf')?.timeZone).toBe('UTC');
  });

  it('a automação de extensão desligada não dispara, mas o relógio segue', async () => {
    const { deps, fired, entries, clock, deactivated } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', { ...scheduled('0 8 * * *'), ownerPluginIds: ['com.x.off'] }, deps);
    deactivated.add('com.x.off');

    clock.now = new Date('2026-10-13T11:00:00Z');
    await runWorkflowClockRound(deps);
    expect(fired).toHaveLength(0);
    expect(entries.get('t1/wf')?.nextRunAt.toISOString()).toBe('2026-10-14T11:00:00.000Z');
  });

  it('grava o último disparo na entrada, com o evento de que a execução nasce', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);

    clock.now = new Date('2026-10-13T11:04:00Z');
    await runWorkflowClockRound(deps);
    expect(entries.get('t1/wf')?.lastRun).toEqual({
      scheduledFor: new Date('2026-10-13T11:00:00Z'),
      ranAt: clock.now,
      outcome: 'fired',
      skipReason: null,
      eventId: `clock_wf_${new Date('2026-10-13T11:00:00Z').getTime()}`,
      records: null,
    });
  });

  it('a ocorrência pulada pela extensão desligada fica registrada com o motivo', async () => {
    const { deps, entries, clock, deactivated } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', { ...scheduled('0 8 * * *'), ownerPluginIds: ['com.x.off'] }, deps);
    deactivated.add('com.x.off');

    clock.now = new Date('2026-10-13T11:00:00Z');
    await runWorkflowClockRound(deps);
    expect(entries.get('t1/wf')?.lastRun).toMatchObject({ outcome: 'skipped', skipReason: 'owners-deactivated', eventId: null });
  });

  it('mudar o horário recalcula o próximo disparo sem apagar o último', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);
    clock.now = new Date('2026-10-13T11:00:00Z');
    await runWorkflowClockRound(deps);

    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 9 * * *'), deps);
    expect(entries.get('t1/wf')?.nextRunAt.toISOString()).toBe('2026-10-13T12:00:00.000Z');
    expect(entries.get('t1/wf')?.lastRun?.scheduledFor.toISOString()).toBe('2026-10-13T11:00:00.000Z');
  });

  it('uma falha não leva o turno das outras', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'bad', scheduled('0 8 * * *'), deps);
    await syncWorkflowClockEntry('t2', 'good', scheduled('0 8 * * *'), deps);
    const realFire = deps.repository.fire;
    deps.repository.fire = async (entry, payload, next, lastRun) => {
      if (entry.definitionId === 'bad') throw new Error('boom');
      return realFire(entry, payload, next, lastRun);
    };

    clock.now = new Date('2026-10-13T11:00:00Z');
    const result = await runWorkflowClockRound(deps);
    expect(result).toMatchObject({ fired: 1, failed: 1 });
    expect(entries.get('t2/good')?.nextRunAt.toISOString()).toBe('2026-10-14T11:00:00.000Z');
  });
});

describe('gatilho de data — o relógio', () => {
  it('a primeira volta olha só o dia que a hora alcança: o passado não dispara', async () => {
    const { deps, entries } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', dated('-3d'), deps);
    const entry = entries.get('t1/wf') as DateReachedClockEntry;
    expect(entry.kind).toBe('dateReached');
    expect(entry.nextRunAt.toISOString()).toBe('2026-10-13T11:00:00.000Z');
    expect(entry.cursorDay).toBe('2026-10-15');
  });

  it('às 8h de 13/10, com -3d, dispara os registros com data 16/10 — uma vez cada', async () => {
    const { deps, published, records, clock } = makeDeps('2026-10-12T12:00:00Z');
    records.push({ id: 'a', dueDate: day('2026-10-16') }, { id: 'b', dueDate: day('2026-10-17') }, { id: 'c', dueDate: day('2026-10-15') });
    await syncWorkflowClockEntry('t1', 'wf', dated('-3d'), deps);

    clock.now = new Date('2026-10-13T11:01:00Z');
    await runWorkflowClockRound(deps);
    await runWorkflowClockRound(deps);

    expect(published.map((event) => event.payload.id)).toEqual(['a']);
    expect(published[0]).toMatchObject({ name: 'prazo.dateReached', target: 'wf' });
  });

  it('a data que muda dispara de novo, para a data nova', async () => {
    const { deps, published, records, clock } = makeDeps('2026-10-12T12:00:00Z');
    records.push({ id: 'a', dueDate: day('2026-10-13') });
    await syncWorkflowClockEntry('t1', 'wf', dated('0d'), deps);

    clock.now = new Date('2026-10-13T11:01:00Z');
    await runWorkflowClockRound(deps);
    records[0].dueDate = day('2026-10-14');
    clock.now = new Date('2026-10-14T11:01:00Z');
    await runWorkflowClockRound(deps);

    expect(published).toHaveLength(2);
  });

  it('relógio parado recupera os dias perdidos, até o teto', async () => {
    const { deps, published, records, clock } = makeDeps('2026-10-12T12:00:00Z');
    records.push({ id: 'a', dueDate: day('2026-10-13') }, { id: 'b', dueDate: day('2026-10-15') });
    await syncWorkflowClockEntry('t1', 'wf', dated('0d'), deps);

    clock.now = new Date('2026-10-16T11:01:00Z');
    await runWorkflowClockRound(deps);
    expect(published.map((event) => event.payload.id).sort()).toEqual(['a', 'b']);
  });

  it('o dia com mais registros que a página continua na volta seguinte', async () => {
    const { deps, published, records, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    for (let index = 0; index < DATE_REACHED_PAGE_SIZE + 5; index += 1) {
      records.push({ id: `r${String(index).padStart(4, '0')}`, dueDate: day('2026-10-13') });
    }
    await syncWorkflowClockEntry('t1', 'wf', dated('0d'), deps);

    clock.now = new Date('2026-10-13T11:01:00Z');
    await runWorkflowClockRound(deps);
    expect(published).toHaveLength(DATE_REACHED_PAGE_SIZE);
    expect((entries.get('t1/wf') as DateReachedClockEntry).page).not.toBeNull();

    await runWorkflowClockRound(deps);
    expect(published).toHaveLength(DATE_REACHED_PAGE_SIZE + 5);
    const settled = entries.get('t1/wf') as DateReachedClockEntry;
    expect(settled.page).toBeNull();
    expect(settled.cursorDay).toBe('2026-10-13');
    expect(settled.nextRunAt.toISOString()).toBe('2026-10-14T11:00:00.000Z');
    expect(settled.lastRun).toMatchObject({ outcome: 'fired', records: DATE_REACHED_PAGE_SIZE + 5 });
  });

  it('o campo que não é data da tela não consulta nada, e o relógio segue', async () => {
    const { deps, published, records, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    records.push({ id: 'a', dueDate: day('2026-10-13') });
    await syncWorkflowClockEntry('t1', 'wf', { ...dated('0d'), dateReached: { field: 'titulo', offset: '0d' } }, deps);

    clock.now = new Date('2026-10-13T11:01:00Z');
    await runWorkflowClockRound(deps);
    expect(published).toHaveLength(0);
    expect(entries.get('t1/wf')?.nextRunAt.toISOString()).toBe('2026-10-14T11:00:00.000Z');
    expect(entries.get('t1/wf')?.lastRun).toMatchObject({ outcome: 'skipped', skipReason: 'date-field-missing' });
  });
});

describe('gatilho de data — a gravação depois da hora', () => {
  const definition = (overrides: Partial<WorkflowDefinition> = {}): WorkflowDefinition => ({
    id: 'wf',
    tenantId: 't1',
    name: 'Aviso',
    eventName: 'prazo.dateReached',
    dateReached: { field: 'dueDate', offset: '0d', at: '08:00' },
    enabled: true,
    version: 1,
    condition: { kind: 'AlwaysTrue' },
    steps: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  });

  const saved = (dueDate: Date): WorkflowEvent => ({
    id: 'ev',
    tenantId: 't1',
    name: 'prazo.saved',
    payload: { id: 'a', dueDate, changeType: 'created' },
    timestamp: new Date(),
  });

  it('o registro que chega ao dia depois da hora dispara na hora, uma vez', async () => {
    const { deps, published, clock } = makeDeps('2026-10-13T15:00:00Z');
    await dateReachedOnSave(saved(day('2026-10-13')), [definition()], deps);
    await dateReachedOnSave(saved(day('2026-10-13')), [definition()], deps);
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ name: 'prazo.dateReached', target: 'wf' });

    clock.now = new Date('2026-10-13T16:00:00Z');
    expect(await dateReachedOnSave(saved(day('2026-10-13')), [definition()], deps)).toBe(0);
  });

  it('antes da hora, quem dispara é o relógio; e dia passado ou futuro não dispara', async () => {
    const { deps, published } = makeDeps('2026-10-13T10:00:00Z');
    await dateReachedOnSave(saved(day('2026-10-13')), [definition()], deps);
    const later = makeDeps('2026-10-13T15:00:00Z');
    await dateReachedOnSave(saved(day('2026-10-12')), [definition()], later.deps);
    await dateReachedOnSave(saved(day('2026-10-14')), [definition()], later.deps);
    expect(published).toHaveLength(0);
    expect(later.published).toHaveLength(0);
  });

  it('o deslocamento conta: com -1d, o prazo de amanhã dispara hoje', async () => {
    const { deps, published } = makeDeps('2026-10-13T15:00:00Z');
    await dateReachedOnSave(saved(day('2026-10-14')), [definition({ dateReached: { field: 'dueDate', offset: '-1d' } })], deps);
    expect(published).toHaveLength(1);
  });

  it('a mesma marca serve às duas metades: o que a gravação disparou o relógio não repete', async () => {
    const { deps, published, records, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', dated('0d'), deps);
    clock.now = new Date('2026-10-13T15:00:00Z');
    records.push({ id: 'a', dueDate: day('2026-10-13') });
    await dateReachedOnSave(saved(day('2026-10-13')), [definition()], deps);
    await runWorkflowClockRound(deps);
    expect(published).toHaveLength(1);
  });
});

describe('runWorkflowClockRound — escritório suspenso (#121)', () => {
  const resumeEntry = (nextRunAt: Date): ResumeClockEntry => ({
    kind: 'resume',
    tenantId: 't1',
    definitionId: 'wf',
    declaredTimeZone: null,
    timeZone: 'UTC',
    nextRunAt,
    ownerPluginIds: [],
    executionId: 'ex1',
    afterStepId: 'delay',
    lastStepId: 'delay',
    event: { id: 'e1', name: 'x.created', payload: {}, timestamp: nextRunAt },
    outputs: {},
    variables: {},
    actor: null,
  });

  it('a retomada não roda: é adiada, e continua lá para quando o escritório voltar', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-13T12:00:00Z');
    const resumed: ResumeClockEntry[] = [];
    deps.resume = async (entry) => { resumed.push(entry); return 'fired'; };
    deps.organizationSuspended = async (tenantId) => tenantId === 't1';
    await deps.repository.save(resumeEntry(new Date('2026-10-13T11:00:00Z')));

    await runWorkflowClockRound(deps);

    expect(resumed).toHaveLength(0);
    expect(entries.get('t1/resume_ex1')?.nextRunAt.getTime()).toBe(clock.now.getTime() + SUSPENDED_RESUME_POSTPONE_MS);

    deps.organizationSuspended = async () => false;
    clock.now = new Date(clock.now.getTime() + SUSPENDED_RESUME_POSTPONE_MS);
    await runWorkflowClockRound(deps);
    expect(resumed).toHaveLength(1);
  });
});

/** Deixa correr tudo o que a volta consegue fazer antes de parar num trabalho que não termina. */
const flush = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/** Um trabalho que nunca termina — é como a volta fica para quem olha a entrada quando a instância morre. */
const never = <T>(): Promise<T> => new Promise<T>(() => undefined);

const minutes = (from: Date, to: Date): number => (to.getTime() - from.getTime()) / 60_000;

describe('runWorkflowClockRound — a ocorrência que sempre falha (#131)', () => {
  it('espera cada vez mais entre as tentativas, e desiste na 5ª: grava a falha, audita, e a data passa para o dia seguinte', async () => {
    const { deps, entries, clock, records, published } = makeDeps('2026-10-12T12:00:00Z');
    records.push({ id: 'a', dueDate: day('2026-10-13') }, { id: 'b', dueDate: day('2026-10-14') });
    await syncWorkflowClockEntry('t1', 'wf', dated('0d'), deps);
    const reports: WorkflowClockGiveUp[] = [];
    deps.reportGivenUp = async (report) => { reports.push(report); };
    const realRecords = deps.repository.recordsInRange;
    let reads = 0;
    deps.repository.recordsInRange = async () => {
      reads += 1;
      // O ponto final da mensagem não é guardado: a frase que a cita já termina em ponto.
      throw new Error('boom.');
    };

    clock.now = new Date('2026-10-13T11:01:00Z');
    const waits: number[] = [];
    for (let visit = 0; visit < 10; visit += 1) {
      const result = await runWorkflowClockRound(deps);
      expect(result.failed).toBe(1);
      const entry = entries.get('t1/wf') as DateReachedClockEntry;
      if (entry.lastRun?.outcome === 'failed') break;
      expect(entry.attempt).toMatchObject({ count: visit + 1, lastFailure: 'boom' });
      expect(entry.attempt?.scheduledFor.toISOString()).toBe('2026-10-13T11:00:00.000Z');
      waits.push(minutes(clock.now, entry.nextRunAt));
      clock.now = entry.nextRunAt;
    }

    expect(waits).toEqual([5, 15, 60, 240]);
    expect(reads).toBe(5);
    const settled = entries.get('t1/wf') as DateReachedClockEntry;
    expect(settled.attempt ?? null).toBeNull();
    expect(settled.lastRun).toMatchObject({ outcome: 'failed', attempts: 5, failure: 'boom', records: 0 });
    expect(settled.lastRun?.scheduledFor.toISOString()).toBe('2026-10-13T11:00:00.000Z');
    expect(settled.cursorDay).toBe('2026-10-13');
    expect(settled.nextRunAt.toISOString()).toBe('2026-10-14T11:00:00.000Z');
    expect(reports).toEqual([expect.objectContaining({
      tenantId: 't1',
      definitionId: 'wf',
      kind: 'dateReached',
      attempts: 5,
      failure: 'boom',
      days: { from: '2026-10-13', to: '2026-10-13' },
    })]);

    // O dia seguinte não fica preso ao que falhou: a janela desistida ficou para trás.
    deps.repository.recordsInRange = realRecords;
    clock.now = new Date('2026-10-14T11:01:00Z');
    await runWorkflowClockRound(deps);
    expect(published.map((event) => event.payload.id)).toEqual(['b']);
    expect((entries.get('t1/wf') as DateReachedClockEntry).lastRun).toMatchObject({ outcome: 'fired', records: 1 });
  });

  it('a instância que morre no meio do trabalho também conta a tentativa — a pane não se repete para sempre', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', dated('0d'), deps);
    const reports: WorkflowClockGiveUp[] = [];
    deps.reportGivenUp = async (report) => { reports.push(report); };
    let reads = 0;
    deps.repository.recordsInRange = () => {
      reads += 1;
      return never();
    };

    clock.now = new Date('2026-10-13T11:01:00Z');
    for (let visit = 1; visit <= 5; visit += 1) {
      void runWorkflowClockRound(deps);
      await flush();
      const entry = entries.get('t1/wf') as DateReachedClockEntry;
      expect(entry.attempt).toMatchObject({ count: visit, lastFailure: null });
      clock.now = entry.nextRunAt;
    }

    await runWorkflowClockRound(deps);
    expect(reads).toBe(5);
    const settled = entries.get('t1/wf') as DateReachedClockEntry;
    expect(settled.lastRun).toMatchObject({ outcome: 'failed', attempts: 5, failure: null });
    expect(settled.nextRunAt.toISOString()).toBe('2026-10-14T11:00:00.000Z');
    expect(reports).toHaveLength(1);
    expect(workflowClockGiveUpText(reports[0]).messageParams.failure).toBe('@core.automation/workflow.clock.failure.unknown');
  });

  it('a pane de uma entrada não cobra a vizinha: a que já falhou roda sozinha, e a inocente dispara', async () => {
    const { deps, entries, clock, records, published } = makeDeps('2026-10-12T12:00:00Z');
    records.push({ id: 'a', dueDate: day('2026-10-13') });
    await syncWorkflowClockEntry('t1', 'bad', dated('0d'), deps);
    await syncWorkflowClockEntry('t2', 'good', dated('0d'), deps);
    const reports: WorkflowClockGiveUp[] = [];
    deps.reportGivenUp = async (report) => { reports.push(report); };
    const realRecords = deps.repository.recordsInRange;
    let killEverything = true;
    deps.repository.recordsInRange = (tenantId, ...rest) =>
      (killEverything || tenantId === 't1' ? never() : realRecords(tenantId, ...rest));

    clock.now = new Date('2026-10-13T11:01:00Z');
    // A primeira pane derruba as duas, que rodavam juntas.
    void runWorkflowClockRound(deps);
    await flush();
    expect(entries.get('t1/bad')?.attempt?.count).toBe(1);
    expect(entries.get('t2/good')?.attempt?.count).toBe(1);
    killEverything = false;

    // Daqui em diante, uma volta a cada 5 minutos por 8 horas.
    for (let tick = 1; tick <= 96; tick += 1) {
      clock.now = new Date(new Date('2026-10-13T11:01:00Z').getTime() + tick * 5 * 60_000);
      void runWorkflowClockRound(deps);
      await flush();
    }

    expect(entries.get('t2/good')?.lastRun).toMatchObject({ outcome: 'fired', records: 1 });
    expect(entries.get('t2/good')?.lastRun?.scheduledFor.toISOString()).toBe('2026-10-13T11:00:00.000Z');
    expect(published).toHaveLength(1);
    expect(entries.get('t1/bad')?.lastRun).toMatchObject({ outcome: 'failed', attempts: 5 });
    expect(reports.map((report) => report.definitionId)).toEqual(['bad']);
  });

  it('a tentativa que dá certo dispara a ocorrência ORIGINAL — o mesmo evento e o mesmo horário — e encerra a tentativa', async () => {
    const { deps, entries, clock, fired } = makeDeps('2026-10-12T12:00:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 8 * * *'), deps);
    const realFire = deps.repository.fire;
    let failures = 1;
    deps.repository.fire = async (...args) => {
      if (failures > 0) {
        failures -= 1;
        throw new Error('transient');
      }
      return realFire(...args);
    };

    clock.now = new Date('2026-10-13T11:00:00Z');
    expect(await runWorkflowClockRound(deps)).toMatchObject({ failed: 1 });
    clock.now = entries.get('t1/wf')?.nextRunAt as Date;
    expect(await runWorkflowClockRound(deps)).toMatchObject({ fired: 1 });

    const occurrence = new Date('2026-10-13T11:00:00Z');
    expect(fired[0].payload.scheduledFor).toEqual(occurrence);
    const settled = entries.get('t1/wf');
    expect(settled?.attempt ?? null).toBeNull();
    expect(settled?.lastRun).toMatchObject({ outcome: 'fired', eventId: clockOccurrenceEventId('wf', occurrence) });
    expect(settled?.nextRunAt.toISOString()).toBe('2026-10-14T11:00:00.000Z');
  });

  it('no horário, a ocorrência é desistida quando a seguinte chega — e a sequência de falhas audita uma vez só', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-12T11:30:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 * * * *'), deps);
    const reports: WorkflowClockGiveUp[] = [];
    deps.reportGivenUp = async (report) => { reports.push(report); };
    deps.repository.fire = async () => { throw new Error('boom'); };

    clock.now = new Date('2026-10-12T12:00:00Z');
    const visit = async (): Promise<void> => {
      await runWorkflowClockRound(deps);
      const next = (entries.get('t1/wf') as WorkflowClockEntry).nextRunAt;
      if (next.getTime() > clock.now.getTime()) clock.now = next;
    };
    for (let count = 0; count < 4; count += 1) await visit();

    const first = entries.get('t1/wf');
    expect(first?.lastRun).toMatchObject({ outcome: 'failed', attempts: 3 });
    expect(first?.lastRun?.scheduledFor.toISOString()).toBe('2026-10-12T12:00:00.000Z');
    expect(first?.nextRunAt.toISOString()).toBe('2026-10-12T13:00:00.000Z');
    expect(reports).toHaveLength(1);

    for (let count = 0; count < 4; count += 1) await visit();
    const second = entries.get('t1/wf');
    expect(second?.lastRun).toMatchObject({ outcome: 'failed', attempts: 3 });
    expect(second?.lastRun?.scheduledFor.toISOString()).toBe('2026-10-12T13:00:00.000Z');
    expect(reports).toHaveLength(1);
  });

  it('cada desistência sai como sinal operacional — uma linha JSON com o id, que o alerta da instalação vigia (#137)', async () => {
    const { deps, entries, clock } = makeDeps('2026-10-12T11:30:00Z');
    await syncWorkflowClockEntry('t1', 'wf', scheduled('0 * * * *'), deps);
    const errors: string[] = [];
    deps.logger = { ...deps.logger, error: (message) => { errors.push(message); } };
    deps.repository.fire = async () => { throw new Error('boom'); };

    clock.now = new Date('2026-10-12T12:00:00Z');
    for (let count = 0; count < 8; count += 1) {
      await runWorkflowClockRound(deps);
      const next = (entries.get('t1/wf') as WorkflowClockEntry).nextRunAt;
      if (next.getTime() > clock.now.getTime()) clock.now = next;
    }

    // Ao contrário da auditoria, o sinal não é deduplicado: a política do alerta é que limita o envio.
    const signals = errors
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(signals).toHaveLength(2);
    expect(errors.filter((line) => line.startsWith('{')).every((line) => !line.includes('\n'))).toBe(true);
    expect(signals[0]).toMatchObject({
      [OPERATIONAL_SIGNAL_FIELD]: 'workflow.clock.given-up',
      severity: 'ERROR',
      tenantId: 't1',
      definitionId: 'wf',
      kind: 'schedule',
      scheduledFor: '2026-10-12T12:00:00.000Z',
      attempts: 3,
      failure: 'boom',
    });
    expect(signals[0].message).toContain('t1/wf');
  });

  it('a retomada não passa pela reserva: ela já roda uma vez só', async () => {
    const { deps, clock, leases } = makeDeps('2026-10-12T12:00:00Z');
    const resumed: string[] = [];
    deps.resume = async (entry) => {
      resumed.push(entry.executionId);
      return 'fired';
    };
    await deps.repository.save({
      tenantId: 't1',
      definitionId: 'wf',
      kind: 'resume',
      executionId: 'ex1',
      afterStepId: 's1',
      lastStepId: null,
      event: { id: 'e1', name: 'x.saved', payload: {}, timestamp: clock.now },
      outputs: {},
      variables: {},
      actor: null,
      declaredTimeZone: null,
      timeZone: 'UTC',
      nextRunAt: clock.now,
      ownerPluginIds: [],
    });
    await runWorkflowClockRound(deps);
    expect(resumed).toEqual(['ex1']);
    expect(leases).toEqual([]);
  });
});

describe('workflowClockGiveUpText (#131)', () => {
  const base: WorkflowClockGiveUp = {
    tenantId: 't1',
    definitionId: 'wf',
    kind: 'schedule',
    scheduledFor: new Date('2026-10-13T11:00:00Z'),
    timeZone: 'America/Sao_Paulo',
    attempts: 5,
    failure: 'boom',
    days: null,
  };

  it('diz a ocorrência no fuso do escritório, as tentativas e a falha', () => {
    expect(workflowClockGiveUpText(base)).toEqual({
      message: '@core.automation/workflow.clock.audit.given-up.text',
      messageParams: { scheduled: '2026-10-13 08:00 (America/Sao_Paulo)', attempts: '5', failure: 'boom' },
    });
  });

  it('na data, diz os dias que ficaram sem aviso', () => {
    expect(workflowClockGiveUpText({ ...base, kind: 'dateReached', days: { from: '2026-10-12', to: '2026-10-13' } })).toEqual({
      message: '@core.automation/workflow.clock.audit.given-up.date',
      messageParams: {
        scheduled: '2026-10-13 08:00 (America/Sao_Paulo)',
        attempts: '5',
        failure: 'boom',
        from: '2026-10-12',
        to: '2026-10-13',
      },
    });
  });
});

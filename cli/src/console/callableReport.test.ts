import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportCallables } from './callableReport.js';
import type { CallableSettlement } from './callableAccess.js';

const context = { projectId: 'acme', region: 'southamerica-east1', origin: 'https://acme.web.app', scope: 'all' as const };

const settlement = (access: Record<string, CallableSettlement['checks'][number]['access']>): CallableSettlement => ({
  checks: Object.entries(access).map(([name, value]) => ({ name, access: value, status: null })),
  granted: [],
  policy: null,
  sample: 'getUserInfo',
});

describe('o relatório da conferência das callables', () => {
  let printed: string[] = [];

  beforeEach(() => {
    printed = [];
    const keep = (text: unknown): boolean => { printed.push(String(text)); return true; };
    vi.spyOn(process.stdout, 'write').mockImplementation(keep);
    vi.spyOn(process.stderr, 'write').mockImplementation(keep);
  });
  afterEach(() => vi.restoreAllMocks());

  it('diz qual foi chamada, para não prometer que todas responderam (#152)', () => {
    expect(reportCallables(settlement({ getUserInfo: 'reachable', runAction: 'reachable' }), context)).toEqual([]);
    expect(printed.join('\n')).toContain('all 2 callable(s) accept calls');
    expect(printed.join('\n')).toContain('getUserInfo answered https://acme.web.app');
  });

  it('a que não pôde ser lida não é contada como sucesso, e diz a permissão que falta', () => {
    reportCallables(settlement({ getUserInfo: 'reachable', runAction: 'unread' }), context);
    expect(printed.join('\n')).toContain('run.services.getIamPolicy');
    expect(printed.join('\n')).not.toContain('accept calls');
  });

  it('devolve as que recusam, com o comando de cada uma', () => {
    expect(reportCallables(settlement({ getUserInfo: 'reachable', runAction: 'blocked' }), context)).toEqual(['runAction']);
    expect(printed.join('\n')).toContain('add-iam-policy-binding runaction');
  });
});

import { describe, expect, it } from 'vitest';
import {
  CPU_QUOTA_EXHAUSTED,
  CPU_QUOTA_FLOOR_VCPU,
  cpuQuotaFrom,
  cpuQuotaWarning,
} from './cpuQuota.js';

/** A resposta da Service Usage para `run.googleapis.com/cpu_allocation`, como veio de um projeto novo. */
const metric = (regionLimit: string, defaultLimit = '20000') => ({
  name: 'projects/1/services/run.googleapis.com/consumerQuotaMetrics/run.googleapis.com%2Fcpu_allocation',
  consumerQuotaLimits: [
    {
      name: '…/limits/%2Fmin%2Fproject%2Fregion',
      unit: '1/min/{project}/{region}',
      quotaBuckets: [
        { effectiveLimit: defaultLimit, defaultLimit: '20000' },
        { effectiveLimit: regionLimit, defaultLimit: '20000', dimensions: { region: 'southamerica-east1' } },
      ],
    },
  ],
});

describe('a cota de CPU do Cloud Run (#140)', () => {
  it('lê o limite da região, em vCPU', () => {
    expect(cpuQuotaFrom(metric('20000'), 'southamerica-east1')).toBe(20);
    expect(cpuQuotaFrom(metric('200000'), 'southamerica-east1')).toBe(200);
  });

  it('cai no padrão do projeto numa região sem balde próprio', () => {
    expect(cpuQuotaFrom(metric('200000', '40000'), 'us-central1')).toBe(40);
  });

  it('ilimitado não é aviso, e resposta estranha não é número', () => {
    expect(cpuQuotaFrom(metric('-1'), 'southamerica-east1')).toBe(Number.POSITIVE_INFINITY);
    expect(cpuQuotaFrom({}, 'southamerica-east1')).toBeNull();
    expect(cpuQuotaFrom(null, 'southamerica-east1')).toBeNull();
  });

  it('avisa abaixo do piso, com o pedido exato, e cala a partir dele', () => {
    const lines = cpuQuotaWarning(20, 'acme', 'southamerica-east1').join('\n');
    expect(lines).toContain('CpuAllocPerProjectRegion');
    expect(lines).toContain('southamerica-east1');
    expect(lines).toContain('https://console.cloud.google.com/iam-admin/quotas?project=acme');
    expect(cpuQuotaWarning(CPU_QUOTA_FLOOR_VCPU, 'acme', 'southamerica-east1')).toEqual([]);
  });

  it('reconhece a recusa do health check e as respostas do Cloud Run sem instância', () => {
    expect(CPU_QUOTA_EXHAUSTED.test(
      'Could not create or update Cloud Run service parsepushemail, Container Healthcheck failed.'
      + ' Quota exceeded for total allowable CPU per project per region.',
    )).toBe(true);
    expect(CPU_QUOTA_EXHAUSTED.test('The request was aborted because there was no available instance.')).toBe(true);
    expect(CPU_QUOTA_EXHAUSTED.test('Build failed: npm ci exited with code 1')).toBe(false);
  });
});

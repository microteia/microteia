import { accessToken } from './firestoreRest.js';

/**
 * A cota de CPU do Cloud Run por projeto e região (`CpuAllocPerProjectRegion`, métrica
 * `run.googleapis.com/cpu_allocation`).
 *
 * Toda function de 2ª geração é um serviço do Cloud Run, e cada instância de pé — inclusive a ociosa,
 * que vive uns 15 minutos — segura a CPU dela contra esta cota. Um projeto novo nasce com 20 vCPU; o
 * pacote tem mais de cem functions de 1 vCPU, e cada gravação de registro acorda sete ou oito gatilhos.
 * Numa instalação de produção, trinta gravações em quatro minutos bastaram para centenas de recusas por
 * minuto, e o deploy falhava no health check da revisão nova (#140). O aumento automático foi negado
 * quatro vezes; só o pedido com justificativa anda.
 */
export const CPU_QUOTA_ID = 'CpuAllocPerProjectRegion';
export const CPU_QUOTA_NAME = 'Total CPU allocation, per project per region';

/** Abaixo disto, o aviso. É só aviso: a instalação pequena funciona com menos, e quem decide é o dono. */
export const CPU_QUOTA_FLOOR_VCPU = 100;

/**
 * A resposta de um serviço que não conseguiu instância por falta de cota. As três formas foram vistas:
 * a falha do health check no deploy, e as duas respostas do Cloud Run a uma chamada.
 */
export const CPU_QUOTA_EXHAUSTED = /cpu_allocation|Quota exceeded for total allowable CPU|no available instance|waiting too long for an available instance/i;

const METRIC_URL = (projectId: string): string =>
  `https://serviceusage.googleapis.com/v1beta1/projects/${projectId}/services/run.googleapis.com`
  + '/consumerQuotaMetrics/run.googleapis.com%2Fcpu_allocation';

interface QuotaBucket {
  effectiveLimit?: unknown;
  dimensions?: Record<string, unknown>;
}

interface QuotaLimit {
  unit?: unknown;
  quotaBuckets?: QuotaBucket[];
}

/**
 * O limite da região, em vCPU, tirado da resposta da Service Usage. A Service Usage, e não a Cloud
 * Quotas: esta exige a API habilitada no projeto, e nenhum projeto de escritório a tem.
 *
 * O balde da região vence o balde sem dimensão, que é o padrão do projeto. O valor vem em milésimos de
 * vCPU. `-1` é ilimitado. `null` quando a resposta não tem a forma esperada.
 */
export const cpuQuotaFrom = (response: unknown, region: string): number | null => {
  if (typeof response !== 'object' || response === null) return null;
  const limits = (response as { consumerQuotaLimits?: unknown }).consumerQuotaLimits;
  if (!Array.isArray(limits)) return null;

  const perRegion = (limits as QuotaLimit[]).find((limit) => String(limit.unit ?? '').includes('{region}'));
  const buckets = perRegion?.quotaBuckets ?? [];
  const bucket = buckets.find((entry) => entry.dimensions?.region === region)
    ?? buckets.find((entry) => entry.dimensions === undefined || Object.keys(entry.dimensions).length === 0);
  if (bucket === undefined) return null;

  const milli = Number(bucket.effectiveLimit);
  if (!Number.isFinite(milli)) return null;
  return milli < 0 ? Number.POSITIVE_INFINITY : milli / 1000;
};

/** Nunca lança: a leitura serve para AVISAR, e não saber não é motivo para parar um comando. */
export const readCpuQuota = async (projectId: string, region: string): Promise<number | null> => {
  try {
    const response = await fetch(METRIC_URL(projectId), {
      headers: { authorization: `Bearer ${await accessToken()}`, 'x-goog-user-project': projectId },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    return cpuQuotaFrom(await response.json(), region);
  } catch {
    return null;
  }
};

/** O pedido exato, para quem vai fazê-lo no console do Google Cloud. */
export const cpuQuotaRequest = (projectId: string, region: string): string[] => [
  `quota:   Cloud Run Admin API, "${CPU_QUOTA_NAME}" (${CPU_QUOTA_ID})`,
  `region:  ${region}`,
  `ask for: ${CPU_QUOTA_FLOOR_VCPU} vCPU (${CPU_QUOTA_FLOOR_VCPU * 1000} if the form counts in milli-vCPU)`,
  `where:   https://console.cloud.google.com/iam-admin/quotas?project=${projectId}`,
];

export const CPU_QUOTA_REFUSAL_NOTE = 'An increase asked without a justification is usually refused on a new project:'
  + ' say that the project runs ~120 Cloud Functions and that each instance holds 1 vCPU.';

/** As linhas do aviso, ou nenhuma quando a cota basta. */
export const cpuQuotaWarning = (vcpu: number, projectId: string, region: string): string[] => {
  if (vcpu >= CPU_QUOTA_FLOOR_VCPU) return [];
  return [
    `Cloud Run in ${region} may hold ${vcpu} vCPU at once in ${projectId}. Every running function`,
    '  instance, idle ones included, holds 1 vCPU against it. Once it is used up, a deploy fails on',
    '  "Quota exceeded for total allowable CPU" and a burst of record writes leaves triggers waiting.',
    `  Ask for at least ${CPU_QUOTA_FLOOR_VCPU}:`,
    ...cpuQuotaRequest(projectId, region).map((line) => `    ${line}`),
    `  ${CPU_QUOTA_REFUSAL_NOTE}`,
  ];
};

/** O aviso único de um deploy em que alguma function esbarrou na cota. */
export const cpuQuotaNotice = (projectId: string): string =>
  'the CPU quota of Cloud Run was used up during this deploy, and a function whose new revision cannot'
  + ' start fails its health check. The previous revision keeps serving; run the same command again once'
  + ` instances go idle (about 15 minutes), and ask for a larger "${CPU_QUOTA_NAME}" (${CPU_QUOTA_ID}) at`
  + ` https://console.cloud.google.com/iam-admin/quotas?project=${projectId}`;

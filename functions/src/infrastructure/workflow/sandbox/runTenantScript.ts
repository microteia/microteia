import { identifyActor } from '../identifyActor';
import { getDI } from '../../di/container';
import { getDb } from '../../firebase/initFirebase';
import { applyParameterDefaults } from '../../../domain/schema/eventCatalog';
import { ruleIssueParams } from '../../../domain/schema/fieldRules';
import { formatAndValidateParameters } from '../../../domain/schema/parameterRules';
import { parseDateOnly } from '../../../domain/schema/mutationSpec';
import { runScriptSandbox } from './runScriptSandbox';
import { FirestoreWorkflowQueryRepository } from '../../../data/services/FirestoreWorkflowQueryRepository';
import { FirestoreWorkflowRecordFetcher } from '../../../data/services/FirestoreWorkflowRecordFetcher';
import { FirestoreWorkflowMutationRepository } from '../../../data/services/FirestoreWorkflowMutationRepository';
import type { WorkflowQueryDeps } from '../query/runWorkflowQuery';
import type { WorkflowMutationDeps } from '../mutation/runWorkflowMutation';
import type { WorkflowContext, WorkflowLogger } from '../../../domain/entities/WorkflowContext';
import type { WorkflowParameter } from '../../../domain/entities/Workflow';
import type { RunScriptResult } from '../../../domain/repositories/artifactPorts';
import { tenantTimeZone } from '../../settings/tenantTimeZone';
import { mentionsBusinessDays } from '../../../domain/schema/time/businessDays';
import { tenantBusinessCalendars } from '../../settings/tenantBusinessCalendars';

interface RunScriptLogEntry {
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const coerceScalar = (param: WorkflowParameter, value: unknown): unknown => {
  if (value === null || value === undefined || value === '') return value;
  switch (param.type) {
    case 'Number': {
      const n = typeof value === 'number' ? value : Number(String(value).replace(/[^\d.,-]/g, '').replace(',', '.'));
      return Number.isFinite(n) ? n : value;
    }
    case 'Boolean': {
      if (typeof value === 'boolean') return value;
      return ['true', '1', 'sim', 'yes'].includes(String(value).trim().toLowerCase());
    }
    case 'Date': {
      if (value instanceof Date) return value;
      const dayOnly = parseDateOnly(String(value));
      if (dayOnly) return dayOnly;
      const d = new Date(String(value));
      return Number.isNaN(d.getTime()) ? value : d;
    }
    default:
      return value;
  }
};

const coerceValue = (param: WorkflowParameter, value: unknown): unknown => {
  if (param.type === 'Object') {
    if (!isPlainObject(value)) return value;
    const out: Record<string, unknown> = {};
    for (const field of param.fields ?? []) {
      if (field.key in value) out[field.key] = coerceParam(field, value[field.key]);
    }
    return out;
  }
  return coerceScalar(param, value);
};

const coerceParam = (param: WorkflowParameter, value: unknown): unknown =>
  param.list && Array.isArray(value) ? value.map((item) => coerceValue(param, item)) : coerceValue(param, value);

const coerceProvidedParams = (
  params: WorkflowParameter[],
  provided: Record<string, unknown>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = { ...provided };
  for (const param of params) {
    if (param.key in out) out[param.key] = coerceParam(param, out[param.key]);
  }
  return out;
};

/** Os parâmetros não passaram nas regras declaradas — a callable responde `invalid-argument`. */
export class ScriptParamsRefusal extends Error {
  constructor(readonly messageParams: Record<string, string>) {
    super('@core.automation/handler.script.invalid-params');
  }
}

export interface TenantScriptRun {
  tenantId: string;
  userId: string;
  /** As permissões de quem executa, já conferidas por quem chama. */
  permissions: string[];
  compiledJs: string;
  inputParams: WorkflowParameter[];
  providedParams: Record<string, unknown>;
}

/**
 * Um script de código vindo de fora — a depuração do editor e, desde a #59, a migração de uma extensão
 * instalada pelo servidor. Os dois passam pela MESMA conversão e validação de parâmetros e pelo mesmo
 * sandbox: a migração que a tela mandava à callable `runScript` não pode rodar diferente só porque a
 * instalação mudou de lado. Quem chama confere a permissão antes.
 */
export const runTenantScript = async (run: TenantScriptRun): Promise<RunScriptResult> => {
  const { tenantId, compiledJs } = run;
  const params = run.inputParams;
  const coerced = coerceProvidedParams(params, run.providedParams);
  const ruled = formatAndValidateParameters(params, applyParameterDefaults(params, coerced));
  if (ruled.issues.length > 0) throw new ScriptParamsRefusal(ruleIssueParams(ruled.issues));

  const di = getDI();
  const db = getDb();
  const queryDeps: WorkflowQueryDeps = {
    queryRepository: new FirestoreWorkflowQueryRepository(db),
    fetcher: new FirestoreWorkflowRecordFetcher(db),
    screenProvider: di.getScreenDefinitionCache(),
  };
  const mutationDeps: WorkflowMutationDeps = {
    mutationRepository: new FirestoreWorkflowMutationRepository(db),
    screenProvider: di.getScreenDefinitionCache(),
  };

  const logs: RunScriptLogEntry[] = [];
  const logger: WorkflowLogger = {
    info: (message) => logs.push({ level: 'INFO', message }),
    warn: (message) => logs.push({ level: 'WARN', message }),
    error: (message) => logs.push({ level: 'ERROR', message }),
  };

  const context: WorkflowContext = {
    event: { id: '', tenantId, name: 'script.debug', payload: {}, timestamp: new Date() },
    outputs: {},
    variables: {},
    services: {
      logger,
      now: () => new Date(),
      timeZone: await tenantTimeZone(tenantId, run.userId),
      businessCalendarsOf: tenantBusinessCalendars,
      ...(mentionsBusinessDays(compiledJs) ? { businessCalendars: await tenantBusinessCalendars(tenantId) } : {}),
    },
    logger,
    execution: { id: crypto.randomUUID(), workflowDefinitionId: '', tenantId },
    actor: await identifyActor(run.userId, 'ui', run.permissions),
    input: ruled.data,
  };

  try {
    const outputs = await runScriptSandbox(compiledJs, ruled.data, context, queryDeps, mutationDeps);
    return { outputs, logs, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { outputs: null, logs, error: message };
  }
};

// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/repositories/artifactPorts.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { WorkflowDefinition, WorkflowParameter, WorkflowStep } from '../entities/Workflow';
import type { Script } from '../entities/Script';
import type { WorkflowContentOrigin } from '../schema/workflowVersion';

/**
 * O que a instalação de extensão (#59) precisa de workflows e de scripts — e só isso.
 *
 * O front e o servidor têm, cada um, o seu repositório de workflow e de script, com formas diferentes:
 * o do servidor serve ao MOTOR (ler para executar), o do front serve às telas. A convergência dos
 * artefatos roda nos dois lados desde a #59, e depender do repositório inteiro a amarraria a um deles.
 * A porta é o recorte comum; o repositório do front a satisfaz por estrutura, e o do servidor a
 * implementa com o Admin SDK.
 */
export interface WorkflowArtifactRepository {
  getWorkflowDefinitions(tenantId: string): Promise<WorkflowDefinition[]>;
  /** `id` presente = identificador escolhido por quem cria; ausente = gerado pelo banco. */
  createWorkflowDefinition(
    tenantId: string,
    data: Omit<WorkflowDefinition, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>,
    id?: string,
  ): Promise<WorkflowDefinition>;
  updateWorkflowDefinition(
    tenantId: string,
    id: string,
    data: Partial<Omit<WorkflowDefinition, 'id' | 'tenantId' | 'createdAt'>>,
  ): Promise<void>;
  /** `origin` ausente é EDIÇÃO; a instalação de extensão diz que é ela (ver `WorkflowContentOrigin`). */
  updateWorkflowSteps(tenantId: string, id: string, steps: WorkflowStep[], origin?: WorkflowContentOrigin): Promise<void>;
  deleteWorkflowDefinition(tenantId: string, id: string): Promise<void>;
}

export interface ScriptArtifactRepository {
  getScripts(tenantId: string): Promise<Script[]>;
  /** `id` é o IDENTIFICADOR escolhido. Ver `IActionRepository.create`. */
  createScript(
    tenantId: string,
    data: Omit<Script, 'id' | 'tenantId' | 'createdAt' | 'updatedAt'>,
    id?: string,
  ): Promise<Script>;
  updateScript(
    tenantId: string,
    id: string,
    data: Partial<Omit<Script, 'id' | 'tenantId' | 'createdAt'>>,
  ): Promise<void>;
  deleteScript(tenantId: string, id: string): Promise<void>;
}

export interface ScriptRunLogEntry {
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
}

export interface RunScriptInput {
  tenantId: string;
  compiledJs: string;
  inputParams: WorkflowParameter[];
  providedParams?: Record<string, unknown>;
}

export interface RunScriptResult {
  outputs: Record<string, unknown> | null;
  logs: ScriptRunLogEntry[];
  error: string | null;
}

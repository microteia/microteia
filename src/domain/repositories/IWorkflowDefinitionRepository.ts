import type { WorkflowDefinition } from '../entities/Workflow';
import type { WorkflowArtifactRepository } from './artifactPorts';

export interface IWorkflowDefinitionRepository extends WorkflowArtifactRepository {
  subscribeToWorkflowDefinitions(tenantId: string, onUpdate: (definitions: WorkflowDefinition[]) => void): () => void;
  getWorkflowDefinitionById(tenantId: string, id: string): Promise<WorkflowDefinition | null>;
}

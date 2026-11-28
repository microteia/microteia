import type { Script } from '../entities/Script';
import type { RunScriptInput, RunScriptResult, ScriptArtifactRepository } from './artifactPorts';

export type { ScriptRunLogEntry, RunScriptInput, RunScriptResult } from './artifactPorts';

export interface IScriptRepository extends ScriptArtifactRepository {
  runScript(input: RunScriptInput): Promise<RunScriptResult>;
  subscribeToScripts(tenantId: string, onUpdate: (scripts: Script[]) => void): () => void;
  getScriptById(tenantId: string, id: string): Promise<Script | null>;
}

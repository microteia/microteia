// ═══════════════════════════════════════════════════════════════════════════
// ⚠️  ARQUIVO GERADO POR scripts/sync-schemas.cjs — NÃO EDITE.
// Fonte única: src/domain/repositories/IReportDefinitionRepository.ts
// Para alterar, edite a fonte e rode: npm run sync-schemas
// ═══════════════════════════════════════════════════════════════════════════

import type { ReportDefinition } from '../entities/Report';
import type { ReportResult } from '../schema/report/reportResult';
import type { ReportSpec } from '../schema/report/reportSpec';
import type { ReportSpecIssue } from '../schema/report/validateReportSpec';
import type { ReportDrillResult, ReportDrillTarget } from '../schema/report/aggregateRows';

/** Sem `vouch`: o aval é gravado só pelo servidor, e as regras recusam a escrita que o tocar. */
export type ReportDefinitionInput = Omit<
  ReportDefinition,
  'id' | 'tenantId' | 'createdAt' | 'updatedAt' | 'vouch'
>;

export interface RunReportInput {
  tenantId: string;
  /** A chave do relatório gravado. Excludente com `spec`. */
  reportId?: string;
  /** `reportId` é de um relatório PESSOAL (`personalReports`): o servidor confere que é de quem pede. */
  personal?: boolean;
  /** O spec CRU — a pré-visualização da autoria. Exige `reports.manage`. */
  spec?: ReportSpec;
  /** Os valores que o leitor preencheu nos filtros declarados. */
  prompts?: Record<string, unknown>;
  /** O recorte clicado — devolve também os registros dele (`RunReportResult.drill`). */
  drill?: ReportDrillTarget;
  /** O container de trabalho escolhido na barra do topo (#107); ausente = "todos os meus". */
  container?: string;
}

export interface RunReportResult {
  result: ReportResult | null;
  /** Avisos: o que degradou sem impedir o relatório de rodar. */
  issues: ReportSpecIssue[];
  /** REFERÊNCIA de mensagem; `errorParams` traz o que a frase interpola. */
  error: string | null;
  errorParams?: Record<string, string>;
  /** Os registros do recorte, quando o pedido trouxe `drill`. */
  drill?: ReportDrillResult;
  /**
   * O container que DE FATO estreitou o relatório (#107). É o servidor que diz: a coleção que o
   * container não governa, o rollup que não se separa por raiz e a série rodam inteiros mesmo com um
   * container escolhido. Opcional porque um servidor anterior à #107 não o manda.
   */
  container?: string | null;
}

export interface IReportDefinitionRepository {
  getAll(tenantId: string): Promise<ReportDefinition[]>;
  subscribeToReports(tenantId: string, onUpdate: (reports: ReportDefinition[]) => void): () => void;
  getById(tenantId: string, reportId: string): Promise<ReportDefinition | null>;
  /**
   * `id` é a CHAVE escolhida (`faturamento`), e não um id gerado: é ela que a aba (`rep:<key>`), o
   * deep link e o nó `report` do Widget DSL citam. Ausente, o banco gera um.
   */
  create(tenantId: string, data: ReportDefinitionInput, id?: string): Promise<ReportDefinition>;
  update(tenantId: string, reportId: string, data: Partial<ReportDefinitionInput>): Promise<void>;
  delete(tenantId: string, reportId: string): Promise<void>;
  /**
   * Executa o relatório no SERVIDOR e devolve o agregado.
   *
   * Nunca as linhas: os registros varridos não atravessam a rede, e é lá que a leitura de cada
   * coleção que o relatório toca é cobrada.
   */
  runReport(input: RunReportInput): Promise<RunReportResult>;
  /**
   * AVALIZA o relatório restrito (#33): o servidor confere que quem salva lê tudo o que ele toca e grava
   * o aval — o campo que o cliente não escreve. Recusa nomeando a permissão que falta.
   */
  vouch(tenantId: string, reportId: string): Promise<void>;
}

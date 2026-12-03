import type { WorkflowExecution } from '../entities/Workflow';

export interface IWorkflowExecutionRepository {
  create(execution: WorkflowExecution): Promise<void>;
  /**
   * Grava só o RESUMO da execução que começou (`RUNNING`), sem detalhe: as linhas vêm no `create` do fim,
   * que o substitui. É o rastro que sobra quando a plataforma derruba a instância no meio.
   */
  markRunning(execution: WorkflowExecution): Promise<void>;
  /**
   * O `markRunning` que RESERVA: grava só se a execução ainda não existe, e devolve `false` quando outra
   * entrega do mesmo evento já a reservou. É o que deixa o barramento ser reentregue sem rodar uma
   * automação duas vezes (#110).
   */
  claimRunning(execution: WorkflowExecution): Promise<boolean>;
  findById(tenantId: string, id: string): Promise<WorkflowExecution | null>;
  /**
   * As execuções que um evento disparou.
   *
   * Devolve LISTA, e não uma: o barramento de eventos abre em leque, e um mesmo evento pode acordar
   * mais de um fluxo. O caso do "Executar" — um evento com o fluxo-alvo no payload — tem uma só, e
   * fingir que é sempre assim esconderia as outras de quem pergunta pelo desfecho.
   *
   * Vazio significa que o motor ainda não começou, e não que nada vai acontecer: a publicação e a
   * execução são invocações diferentes.
   */
  findByEventId(tenantId: string, eventId: string): Promise<WorkflowExecution[]>;
}

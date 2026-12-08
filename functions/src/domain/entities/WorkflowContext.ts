import type { BusinessCalendarSet } from '../schema/time/businessDays';
import type { QuerySpec } from '../schema/querySpec';
import type { ExtensionStepResolution } from '../services/extensionSteps';
import type { WorkflowWait } from '../schema/workflowWait';
import type { InputMapping, WorkflowEvent, WorkflowParameter } from './Workflow';
import type { PortalVerifiedIdentity } from '../schema/portalIdentity';
import type { RecordReader } from '../schema/memberVisibility';

/**
 * O `message` do logger do MOTOR é uma REFERÊNCIA (`@core.automation/…`), e `params` traz o que a
 * frase interpola — a linha é gravada em `execution.logs` e lida na tela, no idioma de quem lê.
 * O `console.log` que o Script do escritório emite entra pelo mesmo método como texto cru: quem
 * resolve trata o que não começa com `@` como já pronto, então as duas naturezas convivem.
 */
export interface WorkflowLogger {
  info(message: string, params?: Record<string, string>): void;
  warn(message: string, params?: Record<string, string>): void;
  error(message: string, params?: Record<string, string>): void;
}

export interface WorkflowServices {
  logger: WorkflowLogger;
  now(): Date;
  /**
   * O fuso do escritório NESTA execução — em que `today()` diz que dia é. Ausente, UTC.
   *
   * É do contexto, e não de um gate de módulo, pela mesma razão de `actor`: uma instância atende
   * escritórios diferentes ao mesmo tempo.
   */
  timeZone?: string;
  /**
   * Resolve o fuso de um escritório (`i18n.timezone`, usuário → escritório → padrão). Quem monta
   * serviços COMPARTILHADOS entre escritórios — o container — fornece este, e não `timeZone`: o
   * fuso é resolvido no começo de cada execução, por `hydrateAndRunWorkflow`.
   */
  timeZoneOf?(tenantId: string, userId?: string): Promise<string>;
  /**
   * Os calendários de dias úteis do escritório NESTA execução — o que `addBusinessDays` conta. `null`
   * é "nenhuma extensão declara calendários", e a conta recusa com erro nomeado. Ausente, ninguém
   * carregou: só se carrega quando a execução cita uma das contas (`mentionsBusinessDays`).
   */
  businessCalendars?: BusinessCalendarSet | null;
  /** Carrega os calendários de um escritório. Mesmo papel de `timeZoneOf` para os serviços compartilhados. */
  businessCalendarsOf?(tenantId: string): Promise<BusinessCalendarSet | null>;
  /**
   * O ORÇAMENTO DE TEMPO desta execução (epoch ms): depois dele o motor não começa outro passo, e o
   * passo que espera algo de fora (HTTP) não espera além dele. Quem o fixa é a PORTA — ela sabe o
   * `timeoutSeconds` da function em que roda (ver `workflowBudget.ts`). Ausente: sem orçamento, como
   * sempre foi.
   */
  deadlineAt?: number;
  /**
   * Espera entre duas tentativas de um passo (`onError.retries`). Injetável para que o teste não
   * durma de verdade; ausente, `setTimeout`.
   */
  sleep?(ms: number): Promise<void>;
  /**
   * Uma PÁGINA de uma consulta, para o `Loop` paginado. Do serviço, e não do executor, porque a consulta
   * é infraestrutura (o banco, a hidratação) e o executor é domínio. Ausente, o laço paginado reprova.
   */
  /**
   * O passo que o registro do núcleo não conhece, procurado nas extensões do escritório (o "conector").
   * `null`: o id nem é de passo de extensão. Ausente, só o núcleo responde.
   */
  extensionStep?(stepDefinitionId: string, tenantId: string): Promise<ExtensionStepResolution | null>;
  queryPage?(
    spec: QuerySpec,
    cursor: string | null,
    pageSize: number,
    context: WorkflowContext,
  ): Promise<WorkflowQueryPage>;
}

export type WorkflowQueryPage =
  | { ok: true; items: Record<string, unknown>[]; cursor: string | null; hasMore: boolean }
  | { ok: false; error: string; errorParams?: Record<string, string> };

/**
 * De onde partiu o gesto de uma PESSOA: o app, um agente de IA pelo MCP em nome dela, o portal — e aí a
 * pessoa é de fora do escritório, sem permissão nenhuma — ou a importação em massa que ela pediu no app.
 */
export type ActorVia = 'ui' | 'agent' | 'portal' | 'import';

/**
 * A pessoa que causou a execução: a IDENTIDADE (uid, nome efetivo, foto, por onde veio) e o ACESSO
 * (as permissões dela nesta execução).
 *
 * As duas metades viajam de forma diferente, e é isso que justifica serem campos separados. A
 * identidade é um fato — quem apertou o botão não muda depois — e atravessa o barramento de eventos.
 * As permissões são um retrato do acesso, que envelhece: só existem na execução EM PROCESSO, e o ator
 * remontado de um evento publicado chega com `permissions: []`.
 */
export interface WorkflowActor {
  userId: string;
  /** O nome efetivo, pela mesma regra do front (apelido → nome completo → displayName → e-mail). */
  name: string;
  photoURL: string;
  via: ActorVia;
  permissions: string[];
  /**
   * O convidado do portal que entrou por um provedor de identidade do escritório: o provedor, a claim
   * que o convite exigia e o nível de confiabilidade que o provedor informou. Ausente para quem entrou
   * pelo link de e-mail — e para todo ator de dentro do escritório.
   */
  verified?: PortalVerifiedIdentity;
}

export interface WorkflowContext {
  event: WorkflowEvent;
  outputs: Record<string, Record<string, unknown>>;
  variables: Record<string, unknown>;
  services: WorkflowServices;
  logger: WorkflowLogger;
  execution: {
    id: string;
    workflowDefinitionId: string;
    tenantId: string;
    /**
     * De que pacote a automação em execução veio, e o `templateId` dela lá — o endereço que não muda de
     * escritório para escritório. É por ele que a trava por estado (`lock.unlockedBy`, #124) reconhece
     * as automações que gravam por cima dela. Ausente fora de uma automação, e na do escritório.
     */
    source?: { pluginId: string; templateId: string } | null;
  };
  /**
   * Os parâmetros que a automação em execução DECLARA. Num fluxo chamado é contra eles, e não contra o
   * evento, que um caminho `Event` resolve — o passo que pergunta o TIPO de um caminho precisa deles
   * (`workflowEventRoot`). Ausente fora de uma automação (Script, relatório, agente).
   */
  parameters?: WorkflowParameter[];
  /**
   * QUEM disparou esta execução, quando alguém disparou.
   *
   * Ausente na automação que nasce de um gatilho: ali não há pessoa, e `hasPermission(...)` responde
   * NÃO — a pergunta "esta pessoa pode?" sem pessoa nenhuma só tem essa resposta segura.
   *
   * Vive no CONTEXTO, e não num gate de módulo como o idioma: uma instância de Cloud Function atende
   * requisições concorrentes, e permissão vazada de uma execução para outra é o defeito que este
   * modelo inteiro existe para não ter.
   */
  actor?: WorkflowActor;
  /**
   * A PESSOA a quem o que esta execução lê é ENTREGUE — e que a visibilidade por registro
   * (`memberVisibility`) restringe.
   *
   * Presente só nas portas que servem uma pessoa diretamente: o agente (MCP) e o relatório. Ausente na
   * automação, inclusive na disparada por um botão: ali quem lê é o ESCRITÓRIO, e a regra do escritório
   * — numerar um protocolo, contar o que está em aberto, achar o registro a encaminhar — precisa da
   * coleção inteira. Restringi-la conforme quem apertou faria a mesma automação gravar dados diferentes
   * por pessoa, e o defeito seria silencioso.
   *
   * Não é derivado de `actor` de propósito: o ator responde por AUTORIA e por `hasPermission`, e existe
   * em toda execução que alguém disparou; o leitor é uma decisão de cada porta.
   */
  reader?: RecordReader;
  input?: Record<string, unknown>;
  // Configuração bruta do step em execução. Permite que um step com inputs dinâmicos (ex:
  // 'Chamar Workflow') resolva chaves de configuração que resolveInputsSafe não conhece.
  stepConfiguration?: Record<string, InputMapping>;
  /** O id do passo que está rodando — é por ele que um passo nomeia o que cria (a tarefa de uma aprovação). */
  stepId?: string;
  /**
   * O passo que está rodando PODE pausar a execução: ela nasceu do barramento e o passo está no nível
   * principal. Quem pausa e cria algo antes de pausar (a tarefa de uma aprovação) pergunta ANTES — sem
   * isto, criaria a tarefa e avisaria as pessoas para o executor recusar a pausa logo depois.
   */
  canSuspend?: boolean;
}

export interface WorkflowResult {
  success: boolean;
  /** REFERÊNCIA de mensagem; `messageParams` traz o que a frase interpola. */
  message?: string;
  messageParams?: Record<string, string>;
  outputs?: Record<string, unknown>;
  // Encerra o workflow imediatamente após este step, atravessando ramos de condição e
  // repetições. O workflow retorna os outputs do último step executado antes do encerramento.
  halt?: boolean;
  /**
   * PAUSA o workflow depois deste step até `resumeAt` — o passo `delay`. Mesmo contrato de `halt`: o
   * passo pede, o executor obedece. Só vale no nível principal do fluxo e numa execução que pode
   * esperar (a que nasce do barramento de eventos); nas outras, o executor recusa.
   */
  suspend?: {
    resumeAt: Date;
    /**
     * A tarefa humana que a pausa espera (passo `approval`). Com ela, a retomada pode vir ANTES de
     * `resumeAt` — pela decisão —, e `resumeAt` passa a ser o prazo: chegar a ele sem decisão expira a
     * tarefa.
     */
    taskId?: string;
    /**
     * O evento que a pausa espera (passo `wait-for`). Como a tarefa, ela pode acabar ANTES de
     * `resumeAt` — quando o evento chega —, e `resumeAt` é o prazo.
     */
    wait?: WorkflowWait;
  };
}

import type { MessageCatalog } from '../../domain/schema/i18n/messages';
import type { QueryPredicate, QuerySpec } from '../../domain/schema/querySpec';
import { QUERY_OPERATORS_WITHOUT_VALUE } from '../../domain/schema/querySpec';
import { PERSONAL_REPORTS_COLLECTION } from '../../domain/schema/report/personalReport';
import type { ReportSpec } from '../../domain/schema/report/reportSpec';
import { promptFromContainer } from '../../domain/schema/report/reportPromptContainer';
import { isSnapshotReport, reportSourceMissing } from '../../domain/schema/report/reportSnapshot';
import { isReportDoor, reportOpenPermissions, reportVouchOf } from '../../domain/schema/report/reportDoor';
import type { ReportDoorSource } from '../../domain/schema/report/reportDoor';
import { FirestoreReportDefinitionReader } from '../../data/repositories/FirestoreReportDefinitionReader';
import { FirestoreReportSnapshotRepository } from '../../data/repositories/FirestoreReportSnapshotRepository';
import { FirebaseRollupRepository } from '../../data/repositories/FirebaseRollupRepository';
import { grants } from '../../domain/schema/access/memberPermissions';
import { workflowRunPermissions } from '../../domain/schema/access/artifactAccess';
import type { WorkflowDoor } from '../../domain/schema/access/artifactAccess';
import { WORKFLOW_CALLED_EVENT } from '../../domain/schema/eventCatalog';
import type { RuleIssue } from '../../domain/schema/fieldRules';
import { ruleIssueParams } from '../../domain/schema/fieldRules';
import { checkAgentInput } from '../../domain/schema/agent/agentInput';
import { AGENT_SEARCH_MAX_RESULTS, AGENT_WORKFLOW_TRIGGERS } from '../../domain/schema/agent/agentOps';
import type { AgentWorkflowTrigger } from '../../domain/schema/agent/agentOps';
import { searchAuditLog } from './agentAuditLog';
import { applyDerivedFields, tableMentionsBusinessDays } from '../../domain/schema/recordRules';
import { withAmbientTimeZone } from '../../domain/schema/clockGate';
import { tenantTimeZone } from '../settings/tenantTimeZone';
import { tenantBusinessCalendars } from '../settings/tenantBusinessCalendars';
import { withAmbientBusinessCalendars } from '../../domain/schema/time/businessDaysGate';
import { resolveQueryTable } from '../../domain/schema/querySpec';
import type { SchemaContext } from '../../domain/schema/screenEntity';
import { isEmptyRuleValue } from '../../domain/schema/fieldRules';
import { resolveLabel } from '../../domain/schema/i18n/messageRef';
import type { WorkflowQueryLimits } from '../workflow/query/runWorkflowQuery';
import { runWorkflowQuery } from '../workflow/query/runWorkflowQuery';
import { recordTextQuery } from '../workflow/query/textScan';
import { RECORD_SEARCH_AGENT_WINDOW, SEARCH_MIN_TERM_LENGTH } from '../../domain/schema/recordSearch';
import { recordSearchReady, searchFieldKeysOf } from '../../domain/services/recordSearchEngine';
import { runWorkflowRemove, runWorkflowUpsert } from '../workflow/mutation/runWorkflowMutation';
import { runReportQuery } from '../report/runReportQuery';
import { workingContainerChoice } from '../report/workingContainer';
import { publishEvent } from '../workflow/publishEvent';
import { FirestoreWorkflowQueryRepository } from '../../data/services/FirestoreWorkflowQueryRepository';
import { FirestoreWorkflowRecordFetcher } from '../../data/services/FirestoreWorkflowRecordFetcher';
import { FirestoreWorkflowMutationRepository } from '../../data/services/FirestoreWorkflowMutationRepository';
import { PERMISSION_REPORTS_MANAGE, PERMISSION_REPORTS_PERSONAL } from '../../domain/schema/access/kernelPermissions';
import { REPORT_DRAFT_MAX_DESCRIPTION } from '../../domain/services/aiReportDraft';
import { draftReportForTenant } from '../report/draftReportForTenant';
import { decideWorkflowTask } from '../workflow/decideWorkflowTask';
import { getDI } from '../di/container';
import { getDb } from '../firebase/initFirebase';
import type { AgentSession } from './authenticateAgent';
import { seesExecutionDetail } from '../../domain/services/executionHistory';
import { withoutBookkeeping } from '../../domain/services/recordBookkeeping';
import { agentReader, agentRun } from './agentContext';
import { readerSeesRecordThrough, resolveMemberVisibility, visibilityLookupOf, visibilityRootOf } from '../../domain/schema/memberVisibility';
import { identifyActor } from '../workflow/identifyActor';
import { toPublishedActor } from '../../domain/engine/workflowActor';
import { agentText } from './agentMessages';
import type { AgentText } from './agentMessages';
import { describeScreen, officeScreens } from './describeScreen';
import { authorizeOperation, permissionCharge, resolveTool } from './agentAuthorization';
import type { PreparedParameters } from './agentParameters';
import { ACTION_SYSTEM_PARAMETERS, prepareParameters } from './agentParameters';
import { describeAgentWorkflow, listAgentWorkflows, previewAgentWorkflow, screenActions } from './agentWorkflows';
import type { AgentDocumentOutcome, AgentUploads } from './agentDocuments';
import { ASSISTANT_SKILL_PART_MAX_CHARS } from '../../domain/schema/assistant/assistantConversation';
import { asAssistantTool } from '../../domain/services/assistantTools';
import { attachAgentDocument, describeDocuments, listAgentDocuments } from './agentDocuments';
import type { TemplateOutcome } from './agentDocumentTemplates';
import { installAgentExtensions } from './agentExtensions';
import { getSkillForAgent, reachableSkills } from './agentSkills';
import {
  agentDocumentAuthor,
  agentDocumentTemplateGuide,
  changeAgentDocumentTemplate,
  getAgentDocumentTemplate,
  listAgentDocumentTemplates,
  saveAgentDocumentTemplate,
} from './agentDocumentTemplates';
import type { DocumentOutputFormat } from '../../domain/schema/document/documentTemplate';
import { DOWNLOAD_RETENTION_MAX_DAYS, isDocumentDestination, isRetentionDays } from '../../domain/schema/document/documentDownloads';

/**
 * Os tetos da varredura para uma pergunta de agente.
 *
 * Maiores que os do motor de automações (300/100) e iguais aos do relatório na varredura, porque um
 * agente pergunta em nome de uma pessoa que está esperando: "achei 300 de talvez mais" é uma resposta
 * pior que uma consulta um pouco mais cara. `complete` continua indo na resposta — é ele que diz ao
 * modelo que estreitar o filtro é necessário, em vez de deixá-lo confiar numa contagem parcial.
 */
const AGENT_QUERY_LIMITS: WorkflowQueryLimits = { maxScan: 2000, maxResults: AGENT_SEARCH_MAX_RESULTS };

/**
 * A recusa, com o DETALHE que permite corrigi-la: as chaves aceitas, cada problema por caminho. A
 * frase diz o primeiro; `details` diz todos, em forma que o modelo lê sem interpretar texto.
 */
export type AgentRefusal = AgentText & { details?: Record<string, unknown> };

export type AgentOperationOutcome =
  | { ok: true; value: unknown }
  | { ok: false; error: AgentRefusal };

const refuse = (
  catalog: MessageCatalog,
  ref: string,
  params?: Record<string, string>,
  details?: Record<string, unknown>,
): AgentOperationOutcome =>
  ({ ok: false, error: { ...agentText(catalog, ref, params), ...(details ? { details } : {}) } });

/** Cada problema de regra com a frase resolvida, para o modelo não depender só do primeiro. */
const issueDetails = (catalog: MessageCatalog, issues: readonly RuleIssue[]): Record<string, unknown> => ({
  issues: issues.map((issue) => ({
    path: issue.path,
    label: issue.label,
    ...agentText(catalog, issue.error, issue.errorParams),
  })),
});

/** A recusa de parâmetros mal formados, a mesma para automação e para ação. */
const refuseParameters = (
  catalog: MessageCatalog,
  prepared: Exclude<PreparedParameters, { ok: true }>,
): AgentOperationOutcome => {
  if (prepared.kind === 'unknown') {
    const params = { unknown: prepared.unknown.join(', '), accepted: prepared.accepted.join(', ') };
    return refuse(
      catalog,
      prepared.accepted.length > 0 ? '@core.access/agent.params.unknown' : '@core.access/agent.params.unknown-none',
      params,
      { unknownParams: prepared.unknown, acceptedParams: prepared.accepted },
    );
  }
  return refuse(
    catalog,
    '@core.automation/run.parameters.invalid',
    // `RuleIssue` já É um `DescribableIssue` — tem `label`, `error` e `errorParams`. Remapeá-lo
    // seria a chance de perder um dos três.
    ruleIssueParams(prepared.issues),
    issueDetails(catalog, prepared.issues),
  );
};

const fromDocumentOutcome = (catalog: MessageCatalog, outcome: AgentDocumentOutcome): AgentOperationOutcome =>
  (outcome.ok ? outcome : refuse(catalog, outcome.error, outcome.params));

const fromTemplateOutcome = (catalog: MessageCatalog, outcome: TemplateOutcome): AgentOperationOutcome =>
  (outcome.ok ? outcome : refuse(catalog, outcome.error, outcome.params, outcome.details));

const asRecord = (value: unknown): Record<string, unknown> =>
  (typeof value === 'object' && value !== null && !Array.isArray(value))
    ? (value as Record<string, unknown>)
    : {};

const asText = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

const agentTriggerFilter = (value: unknown): AgentWorkflowTrigger | 'all' =>
  (AGENT_WORKFLOW_TRIGGERS as readonly unknown[]).includes(value) ? value as AgentWorkflowTrigger : 'all';

/**
 * O filtro do agente vira o filtro do executor.
 *
 * O executor fala `InputMapping` porque serve o motor de automações, onde um filtro pode apontar para
 * a saída de um passo anterior. Um agente não tem passo anterior: ele manda um valor, e o embrulho
 * `Literal` acontece aqui — uma vez, num lugar — em vez de a forma interna aparecer no esquema da
 * ferramenta.
 */
const asPredicates = (where: unknown): QueryPredicate[] =>
  (Array.isArray(where) ? where : []).map((one) => {
    const raw = asRecord(one);
    const op = asText(raw.op) as QueryPredicate['op'];
    return {
      path: asText(raw.path),
      op,
      ...(QUERY_OPERATORS_WITHOUT_VALUE.includes(op)
        ? {}
        : { value: { kind: 'Literal' as const, value: raw.value } }),
    };
  });

const asOrderBy = (orderBy: unknown): QuerySpec['orderBy'] =>
  (Array.isArray(orderBy) ? orderBy : []).map((one) => {
    const raw = asRecord(one);
    return { path: asText(raw.path), dir: raw.dir === 'desc' ? ('desc' as const) : ('asc' as const) };
  });

// Montados aqui, como `runReport.ts` monta os dele: o DI não expõe estes três, e as cinco
// construções que já existem no contêiner são todas locais ao ponto que as usa.
const queryDeps = () => ({
  queryRepository: new FirestoreWorkflowQueryRepository(getDb()),
  fetcher: new FirestoreWorkflowRecordFetcher(getDb()),
  screenProvider: getDI().getScreenDefinitionCache(),
});

/**
 * O rastro do custo de cada busca (#151): que campos foram filtrados, com que operador, e quantos documentos
 * isso leu. O VALOR nunca entra — é dado do escritório. Os caminhos já passaram pela validação da tela.
 */
const logAgentSearch = (
  tenantId: string,
  spec: QuerySpec,
  byText: boolean,
  { count, scanned, complete }: { count: number; scanned: number; complete: boolean },
): void => {
  const filters = [...(byText ? ['text'] : []), ...spec.where.map(({ path, op }) => `${path} ${op}`)];
  console.log(
    `[agent] search_records ${tenantId}/${spec.table} [${filters.join(', ')}]: `
    + `scanned ${scanned}, returned ${count}${complete ? '' : ', incomplete'}`,
  );
};

const mutationRepository = () => new FirestoreWorkflowMutationRepository(getDb());

const mutationDeps = () => ({
  mutationRepository: mutationRepository(),
  screenProvider: getDI().getScreenDefinitionCache(),
});

/**
 * Executa uma operação de agente.
 *
 * A ordem é sempre a mesma, e é ela que faz este arquivo ser um ADAPTADOR e não um motor: resolver a
 * ferramenta, cobrar a permissão declarada, traduzir o argumento para a forma do executor, delegar, e
 * resolver a referência que voltou. Nenhuma regra de negócio, nenhuma validação de campo, nenhuma
 * decisão sobre o que pode ser gravado — tudo isso já mora nos executores, e é lá que ele continua
 * valendo para a tela também.
 */
export const runAgentOperation = async (
  name: string,
  input: Record<string, unknown>,
  requestSession: AgentSession,
  catalog: MessageCatalog,
  /** Os arquivos da conversa do assistente. Ausente = a chamada veio do MCP, e o arquivo vem nela. */
  uploads?: AgentUploads,
): Promise<AgentOperationOutcome> => {
  // O container de trabalho da CHAMADA (#74) estreita a sessão a um container, dentro do teto que o
  // acesso já tem. O pedido fora do teto responde como o que não existe: dizer "existe, mas não é seu"
  // contaria o que o teto existe para esconder.
  const container = typeof input.container === 'string' ? input.container.trim() : '';
  if (container !== '' && requestSession.containers.length > 0 && !requestSession.containers.includes(container)) {
    return refuse(catalog, '@core.records/record.not-found');
  }
  const session: AgentSession = container !== '' ? { ...requestSession, containers: [container] } : requestSession;
  const resolved = resolveTool(name);
  if (resolved === null) return refuse(catalog, '@core.automation/handler.action.not-found');
  const tool = uploads ? asAssistantTool(resolved) : resolved;

  // O esquema publicado é CONFERIDO, e antes de qualquer leitura: um argumento de nome errado era
  // ignorado, e `filters` no lugar de `where` devolvia a coleção inteira como se fosse a resposta.
  const inputIssues = checkAgentInput(tool.inputSchema, input);
  if (inputIssues.length > 0) {
    const [first] = inputIssues;
    return refuse(catalog, first.error, first.params, {
      issues: inputIssues.map((issue) => ({ path: issue.path, ...agentText(catalog, issue.error, issue.params) })),
    });
  }

  const schema = await getDI().getScreenDefinitionCache().getSchemaContext(session.tenantId);
  const authorized = authorizeOperation(session, permissionCharge(schema, tool, input));
  if (!authorized.ok) return refuse(catalog, authorized.error, authorized.params);

  switch (tool.name) {
    case 'list_screens':
      return { ok: true, value: officeScreens(schema, catalog, session) };

    case 'get_skill':
      return getSkillForAgent(await reachableSkills(session), input, catalog, uploads ? ASSISTANT_SKILL_PART_MAX_CHARS : undefined);

    case 'describe_screen': {
      const collection = asText(input.collection);
      const described = describeScreen(schema, catalog, session, collection);
      if (described === null) {
        return refuse(catalog, '@core.automation/mutation.table.unknown', { table: collection });
      }
      const screen = schema.screens.get(collection);
      const [actions, documents, templates] = await Promise.all([
        screen ? screenActions(session.tenantId, screen.id, catalog) : Promise.resolve([]),
        describeDocuments(schema, session.tenantId, collection, catalog),
        screen?.hasDocuments === true
          ? listAgentDocumentTemplates({ collection }, session, catalog)
          : Promise.resolve(null),
      ]);
      // Os modelos que geram documento sobre ESTA tela, para o agente não precisar adivinhar que
      // existe `list_document_templates` quando a pessoa pede "a procuração deste registro".
      const documentTemplates = templates?.ok
        ? (templates.value as { templates: { key: string; title: string; outputs: string[]; state: string; canRender: boolean }[] })
          .templates
          .filter((template) => template.state !== 'disabled')
          .map(({ key, title, outputs, canRender }) => ({ key, title, outputs, canRender }))
        : [];
      return {
        ok: true,
        value: {
          ...described,
          ...(actions.length > 0 ? { actions } : {}),
          ...(documents
            ? { documents: { ...documents, ...(documentTemplates.length > 0 ? { templates: documentTemplates } : {}) } }
            : {}),
        },
      };
    }

    case 'search_records': {
      // `in` sem lista nunca casa com nada (`evaluateResolvedPredicate` exige array), e voltava
      // vazio — que se lê como "não há registro assim".
      const where = Array.isArray(input.where) ? input.where : [];
      const notList = where.findIndex((one) => asRecord(one).op === 'in' && !Array.isArray(asRecord(one).value));
      if (notList >= 0) {
        return refuse(catalog, '@core.access/agent.query.in-needs-list', { path: `where[${notList}].value` });
      }

      const collection = resolveQueryTable(asText(input.collection), schema)?.physicalCollection;
      const text = typeof input.text === 'string' ? recordTextQuery(input.text, RECORD_SEARCH_AGENT_WINDOW) : undefined;
      if (text !== undefined && collection !== undefined) {
        if (searchFieldKeysOf(schema, collection).length === 0) {
          return refuse(catalog, '@core.access/agent.search.no-fields', { collection: asText(input.collection) });
        }
        if (text === null) {
          return refuse(catalog, '@core.access/agent.search.text-too-short', { min: String(SEARCH_MIN_TERM_LENGTH) });
        }
      }

      const spec: QuerySpec = {
        table: asText(input.collection),
        where: asPredicates(input.where),
        orderBy: asOrderBy(input.orderBy),
        limit: typeof input.limit === 'number' ? input.limit : AGENT_QUERY_LIMITS.maxResults,
        projections: [],
      };
      const { context } = await agentRun(session, tool.name);
      const outcome = await runWorkflowQuery(spec, context, queryDeps(), AGENT_QUERY_LIMITS, text ? { text } : {});
      if (!outcome.ok) return refuse(catalog, outcome.error, outcome.errorParams);

      const { results, count, scanned } = outcome.value;
      const indexing = text && collection !== undefined
        ? !(await recordSearchReady(session.tenantId, schema, collection, getDI().getRecordSearchDeps().repository))
        : false;
      const complete = outcome.value.complete && !indexing;
      logAgentSearch(session.tenantId, spec, Boolean(text), { count, scanned, complete });
      return {
        ok: true,
        value: {
          records: results.map(withoutBookkeeping),
          count,
          scanned,
          // O modelo precisa saber que a resposta pode estar incompleta. Sem isto ele trata 200 de
          // talvez 5000 como "todos", e responde uma contagem errada com toda a confiança.
          complete,
          ...(indexing ? { indexing } : {}),
        },
      };
    }

    case 'get_record': {
      // A tabela é RESOLVIDA, e não usada crua: uma tela cuja coleção não leva o nome dela
      // (`dataCollection`) leria o lugar errado, e uma coleção que não existe responderia "registro
      // não encontrado" em vez de dizer que a tela não existe.
      const resolved = resolveQueryTable(asText(input.collection), schema);
      if (resolved === null) {
        return refuse(catalog, '@core.automation/mutation.table.unknown', { table: asText(input.collection) });
      }

      const id = asText(input.id);
      const record = await mutationRepository().getById(session.tenantId, resolved.physicalCollection, id);
      // O registro que a pessoa não vê (`memberVisibility`) responde como o que não existe: dizer
      // "existe, mas não é seu" já contaria o sigilo.
      const visible = record !== null && await readerSeesRecordThrough(
        visibilityLookupOf(schema),
        resolved.physicalCollection,
        agentReader(session),
        record,
        async (rootCollection, ids) => new Map(await Promise.all(ids.map(async (rootId) =>
          [rootId, await mutationRepository().getById(session.tenantId, rootCollection, rootId)] as const))),
        id,
      );
      if (record === null || !visible) return refuse(catalog, '@core.records/record.not-found');

      // O MESMO derive que a busca aplica. Sem ele, o mesmo registro voltaria com campos diferentes
      // por `get_record` e por `search_records` — e o agente concluiria que um deles está errado.
      const timeZone = await tenantTimeZone(session.tenantId, session.userId);
      const calendars = tableMentionsBusinessDays(schema, asText(input.collection))
        ? await tenantBusinessCalendars(session.tenantId)
        : undefined;
      return {
        ok: true,
        value: {
          id,
          ...withAmbientBusinessCalendars(calendars, () =>
            withAmbientTimeZone(timeZone, () =>
              applyDerivedFields(schema, asText(input.collection), withoutBookkeeping(record), new Date()),
            ),
          ),
        },
      };
    }

    case 'create_record':
    case 'update_record': {
      const isUpdate = tool.name === 'update_record';
      const id = asText(input.id);
      if (isUpdate && id === '') return refuse(catalog, '@core.records/record.not-found');

      const { context } = await agentRun(session, tool.name);
      // Criar NUM container (#74): a referência direta a ele, que a chamada deixou vazia, é preenchida;
      // a que aponta outro container é recusada, em vez de corrigida calada.
      const data = { ...asRecord(input.data) };
      if (container !== '' && !isUpdate) {
        const resolvedTable = resolveQueryTable(asText(input.collection), schema);
        const root = resolvedTable ? visibilityRootOf(resolveMemberVisibility(schema, resolvedTable.physicalCollection)) : null;
        if (root && !root.via && resolveMemberVisibility(schema, root.collection)?.container === true) {
          const given = data[root.field];
          if (given === undefined || given === null || given === '') data[root.field] = container;
          else if (given !== container) return refuse(catalog, '@core.access/agent.container.mismatch', { field: root.field });
        }
      }
      // O agente cria em nome de uma pessoa, como o formulário: o campo que ele não manda nasce com o
      // `defaultValue` declarado. Sem isso o registro do agente ficava sem o valor que o do formulário
      // tem, e toda regra que lê `active == true` o tratava como falso (#51).
      const outcome = await runWorkflowUpsert(
        { table: asText(input.collection), ...(id === '' ? {} : { id }), data },
        context,
        mutationDeps(),
        { seedDefaults: true },
      );
      return outcome.ok
        ? { ok: true, value: { id: outcome.value.id, created: outcome.value.created, record: withoutBookkeeping(outcome.value.record) } }
        : refuse(catalog, outcome.error, outcome.errorParams);
    }

    case 'delete_record': {
      const { context } = await agentRun(session, tool.name);
      const outcome = await runWorkflowRemove(
        { table: asText(input.collection), id: asText(input.id) },
        context,
        mutationDeps(),
      );
      return outcome.ok
        ? { ok: true, value: outcome.value }
        : refuse(catalog, outcome.error, outcome.errorParams);
    }

    case 'list_documents':
      return fromDocumentOutcome(
        catalog,
        await listAgentDocuments(schema, session, asText(input.collection), asText(input.recordId), catalog),
      );

    case 'attach_document':
      return fromDocumentOutcome(catalog, await attachAgentDocument(schema, session, input, catalog, uploads));

    case 'run_report':
      // O relatório recebe a sessão SEM o estreitamento da chamada: o container pedido é escolha (#111),
      // aplicada onde ele governa, e não um teto que recusaria o rollup que não se separa por raiz.
      return runAgentReport(input, requestSession, catalog, schema, container);

    case 'list_workflows':
      return {
        ok: true,
        value: {
          workflows: await listAgentWorkflows(session.tenantId, catalog, agentTriggerFilter(input.trigger)),
        },
      };

    case 'describe_workflow':
      return describeWorkflowOperation(input, session, catalog, schema);

    case 'run_workflow':
      return startAgentWorkflow(input, session, catalog, schema);

    case 'get_workflow_run':
      return readAgentWorkflowRun(input, session, catalog);

    case 'run_action':
      return runAgentAction(input, session, catalog);

    case 'draft_report':
      return draftAgentReport(input, session, catalog);

    case 'list_tasks':
      return listAgentTasks(input, session, catalog);

    case 'complete_task':
      return completeAgentTask(input, session, catalog);

    case 'search_audit_log': {
      const outcome = await searchAuditLog(input, session.tenantId, catalog);
      return outcome.ok ? outcome : refuse(catalog, outcome.error, outcome.params);
    }

    case 'list_document_templates':
      return fromTemplateOutcome(catalog, await listAgentDocumentTemplates(input, session, catalog));

    case 'get_document_template':
      return fromTemplateOutcome(catalog, await getAgentDocumentTemplate(input, session, catalog, schema));

    case 'document_template_guide':
      return fromTemplateOutcome(catalog, await agentDocumentTemplateGuide(input, session, catalog));

    case 'save_document_template':
      return fromTemplateOutcome(catalog, await saveAgentDocumentTemplate(input, session, catalog, schema));

    case 'change_document_template':
      return fromTemplateOutcome(catalog, await changeAgentDocumentTemplate(input, session, catalog));

    case 'preview_document':
      return previewAgentDocument(input, session, catalog);

    case 'render_document':
      return renderAgentDocument(input, session, catalog);

    case 'install_extension': {
      const outcome = await installAgentExtensions(input, session, catalog);
      return outcome.ok ? outcome : refuse(catalog, outcome.error, outcome.params);
    }

    default:
      return refuse(catalog, '@core.automation/handler.action.not-found');
  }
};

/**
 * O modelo e os dados que ele mescla: o registro (`collection` + `recordId`) ou o `payload`. Só o que
 * veio é repassado — o caso de uso recusa a combinação que não serve ao modelo, com a frase dele.
 */
const documentDataOf = (input: Record<string, unknown>) => {
  const collection = asText(input.collection);
  const recordId = asText(input.recordId);
  const payload = input.payload;
  return {
    templateKey: asText(input.template),
    ...(collection ? { collection } : {}),
    ...(recordId ? { recordId } : {}),
    ...(typeof payload === 'object' && payload !== null && !Array.isArray(payload)
      ? { payload: payload as Record<string, unknown> }
      : {}),
  };
};

/** As marcas que saíram vazias, com a frase de cada uma — é o que diz ao agente o que corrigir. */
const emptyFieldDetails = (catalog: MessageCatalog, issues: readonly { expression: string; detail: string }[]) =>
  issues.map((issue) => ({
    expression: issue.expression,
    ...agentText(catalog, '@core.documents/render.field-empty', { expression: issue.expression, detail: issue.detail }),
  }));

/**
 * O MESMO caso de uso do gesto e do passo, parado antes de montar o arquivo: o texto pré-visualizado é
 * o texto que o documento terá. Cobra só a leitura, porque nada é anexado.
 */
const previewAgentDocument = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
): Promise<AgentOperationOutcome> => {
  const result = await getDI().getRenderDocumentUseCase().preview({
    tenantId: session.tenantId,
    ...documentDataOf(input),
    chargePermissions: true,
    permissions: session.permissions,
    reader: agentReader(session),
  });
  if (!result.ok) return refuse(catalog, result.error, result.errorParams);
  return {
    ok: true,
    value: {
      fileName: result.fileName,
      output: result.output,
      text: result.text,
      emptyFields: result.issues.length,
      ...(result.issues.length > 0 ? { empty: emptyFieldDetails(catalog, result.issues) } : {}),
    },
  };
};

/** Gerar e entregar, pela porta da callable `renderDocument`: o arquivo do agente é o arquivo da tela. */
const renderAgentDocument = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
): Promise<AgentOperationOutcome> => {
  const output = asText(input.output);
  const fileName = asText(input.fileName);
  const documentType = asText(input.documentType);
  const belongsTo = asText(input.belongsTo);
  const destination = asText(input.destination);
  if (destination && !isDocumentDestination(destination)) {
    return refuse(catalog, '@core.documents/render.destination-unsupported', { destination });
  }
  const expiresInDays = input.expiresInDays;
  if (expiresInDays !== undefined && expiresInDays !== null && !isRetentionDays(expiresInDays)) {
    return refuse(catalog, '@core.documents/template.retention.invalid', {
      value: String(expiresInDays),
      max: String(DOWNLOAD_RETENTION_MAX_DAYS),
    });
  }
  const result = await getDI().getRenderDocumentUseCase().execute({
    tenantId: session.tenantId,
    ...documentDataOf(input),
    ...(output ? { output: output as DocumentOutputFormat } : {}),
    ...(fileName ? { fileName } : {}),
    ...(documentType ? { documentType } : {}),
    ...(belongsTo ? { belongsTo } : {}),
    ...(isDocumentDestination(destination) ? { destination } : {}),
    ...(isRetentionDays(expiresInDays) ? { expiresInDays } : {}),
    chargePermissions: true,
    author: await agentDocumentAuthor(session),
    permissions: session.permissions,
    reader: agentReader(session),
  });
  if (!result.ok) return refuse(catalog, result.error, result.errorParams);
  return {
    ok: true,
    value: {
      document: { id: result.document.id, name: result.document.name, url: result.document.url },
      destination: result.destination,
      ...(result.destination === 'downloads'
        ? { expiresAt: result.document.expiresAt ? result.document.expiresAt.toISOString() : null }
        : {}),
      format: result.output,
      emptyFields: result.issues.length,
      ...(result.issues.length > 0 ? { empty: emptyFieldDetails(catalog, result.issues) } : {}),
    },
  };
};

/**
 * O relatório, com a leitura cobrada do ACESSO e não do usuário.
 *
 * A lista é `reportOpenPermissions` — a mesma que `requireReportAccess` cobra, então o que é
 * exigido nunca divergirá: a permissão própria do relatório e as coleções, inclusive as alcançadas
 * por referência. O que muda é de
 * quem se cobra: aquela chama `requirePermission`, que responde pelo conjunto do USUÁRIO, e usá-la
 * aqui faria um relatório ler uma coleção que o teto do token exclui. Mesma pergunta, outro ator.
 */
/** A caixa do agente: as tarefas abertas de QUEM emitiu o acesso — de ninguém mais. */
const AGENT_TASKS_LIMIT = 50;

/**
 * O rascunho de relatório pela MESMA função da tela (`draftReportForTenant`). Autoria: o acesso precisa de
 * uma das duas permissões de escrever relatório — a do escritório ou a pessoal. Nada é gravado.
 */
const draftAgentReport = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
): Promise<AgentOperationOutcome> => {
  if (!grants(session.permissions, PERMISSION_REPORTS_MANAGE) && !grants(session.permissions, PERMISSION_REPORTS_PERSONAL)) {
    return refuse(catalog, '@core.access/permission.denied', { permission: PERMISSION_REPORTS_MANAGE });
  }
  const description = asText(input.description).trim();
  if (description === '') return refuse(catalog, '@core.automation/handler.params.missing');
  if (description.length > REPORT_DRAFT_MAX_DESCRIPTION) {
    return refuse(catalog, '@core.reports/draft.too-long', { max: String(REPORT_DRAFT_MAX_DESCRIPTION) });
  }
  const outcome = await draftReportForTenant(session.tenantId, description);
  if (!outcome.ok) return refuse(catalog, outcome.error, outcome.errorParams);
  return {
    ok: true,
    value: {
      title: outcome.draft.title,
      spec: outcome.draft.spec,
      issues: outcome.draft.issues.map((issue) => ({
        field: issue.field,
        blocking: issue.severity !== 'warning',
        message: agentText(catalog, issue.error, issue.errorParams).text,
      })),
    },
  };
};

const listAgentTasks = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
): Promise<AgentOperationOutcome> => {
  const asked = Number(input.limit);
  const limit = Number.isFinite(asked) && asked >= 1 ? Math.min(Math.trunc(asked), AGENT_TASKS_LIMIT) : AGENT_TASKS_LIMIT;
  const tasks = await getDI().getWorkflowTaskRepository().listOpenForAssignee(session.tenantId, session.userId, limit);
  return {
    ok: true,
    value: {
      tasks: tasks.map((task) => ({
        taskId: task.id,
        title: resolveLabel(catalog, task.title),
        message: resolveLabel(catalog, task.message),
        outcomes: task.outcomes.map((outcome) => ({ key: outcome.key, label: resolveLabel(catalog, outcome.label) })),
        createdAt: task.createdAt.toISOString(),
        dueAt: task.dueAt ? task.dueAt.toISOString() : null,
        ...(task.target ? { target: task.target } : {}),
      })),
    },
  };
};

/**
 * Decide em nome de quem emitiu o acesso, pela MESMA função da caixa (`decideWorkflowTask`): ela confere,
 * na transação, que essa pessoa está designada — o agente não decide tarefa de ninguém mais.
 */
const completeAgentTask = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
): Promise<AgentOperationOutcome> => {
  const taskId = asText(input.taskId);
  const outcome = asText(input.outcome);
  if (taskId === '' || outcome === '') return refuse(catalog, '@core.automation/handler.params.missing');
  const actor = await identifyActor(session.userId, 'agent', session.permissions);
  const decided = await decideWorkflowTask({
    tenantId: session.tenantId,
    taskId,
    outcome,
    comment: asText(input.comment),
    userId: session.userId,
    userName: actor?.name ?? '',
  });
  return decided.ok ? { ok: true, value: { status: decided.pending ? 'voted' : 'decided', taskId } } : refuse(catalog, decided.error);
};

/**
 * O relatório que o agente pediu, pelo MESMO endereço que `office/reports` lista: a chave, e o id do
 * documento como reserva. Lia só pelo id, e o relatório instalado por extensão — cujo id não é a
 * chave — aparecia na lista e era "não encontrado" ao rodar.
 *
 * O do escritório vence a colisão, como na tela; depois, os PESSOAIS de quem emitiu o acesso.
 */
const findAgentReport = async (session: AgentSession, reference: string): Promise<{ id: string; data: Record<string, unknown> } | null> => {
  if (reference === '') return null;
  const tenant = getDb().collection('tenants').doc(session.tenantId);
  const shared = tenant.collection('reports');
  const byKey = await shared.where('key', '==', reference).limit(1).get();
  if (!byKey.empty) return { id: byKey.docs[0].id, data: byKey.docs[0].data() };
  const byId = await shared.doc(reference).get();
  if (byId.exists) return { id: byId.id, data: byId.data() ?? {} };

  const personal = tenant.collection(PERSONAL_REPORTS_COLLECTION);
  const mineByKey = await personal.where('ownerId', '==', session.userId).where('key', '==', reference).limit(1).get();
  if (!mineByKey.empty) return { id: mineByKey.docs[0].id, data: mineByKey.docs[0].data() };
  const mineById = await personal.doc(reference).get();
  return mineById.exists && mineById.get('ownerId') === session.userId ? { id: mineById.id, data: mineById.data() ?? {} } : null;
};

const runAgentReport = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
  schema: SchemaContext,
  container: string,
): Promise<AgentOperationOutcome> => {
  const reportId = asText(input.report);
  const found = await findAgentReport(session, reportId);
  if (!found) return refuse(catalog, '@core.reports/handler.not-found', { id: reportId });

  const spec = (found.data as { spec?: ReportSpec }).spec;
  if (!spec) return refuse(catalog, '@core.reports/handler.spec.missing');
  const door: ReportDoorSource = {
    id: found.id,
    sourceId: typeof found.data.sourceId === 'string' ? found.data.sourceId : null,
    ownerId: typeof found.data.ownerId === 'string' ? found.data.ownerId : null,
    spec,
    vouch: reportVouchOf(found.data.vouch),
  };

  // A série cobra a leitura do relatório de ORIGEM; sem ele, recusa — falha fechada.
  const reports = new FirestoreReportDefinitionReader(getDb());
  const source = isSnapshotReport(spec) ? (await reports.find(session.tenantId, spec.dataset.table))?.spec : undefined;
  const required = reportOpenPermissions(door, schema, source);
  if (required === null) {
    const missing = reportSourceMissing(spec);
    return refuse(catalog, missing.error, missing.errorParams);
  }
  for (const permission of required) {
    if (!grants(session.permissions, permission)) {
      return refuse(catalog, '@core.access/permission.denied', { permission });
    }
  }

  const prompts = asRecord(input.prompts);
  const declared = spec.presentation?.prompts ?? [];
  const accepted = declared.map((prompt) => prompt.key);
  const unknown = Object.keys(prompts).filter((key) => !accepted.includes(key));
  if (unknown.length > 0) {
    return refuse(
      catalog,
      accepted.length > 0 ? '@core.access/agent.prompts.unknown' : '@core.access/agent.prompts.unknown-none',
      { unknown: unknown.join(', '), accepted: accepted.join(', ') },
      { unknownFilters: unknown, acceptedFilters: accepted },
    );
  }
  // O filtro ligado ao container (#120) fica para o relatório decidir: com container, é ele quem sabe se o
  // caminho alcança a tela de container — no esquema do rollup e da série inclusive, que este não tem — e
  // recusa pelo mesmo `prompt.required.missing` quando não alcança.
  const missing = declared.find((prompt) =>
    prompt.required === true && prompt.default === undefined
    && !(promptFromContainer(prompt) && container.trim() !== '')
    && isEmptyRuleValue(prompts[prompt.key]));
  if (missing) {
    return refuse(catalog, '@core.access/agent.prompts.required', {
      key: missing.key,
      label: resolveLabel(catalog, missing.label ?? missing.key),
    });
  }

  const { context: agentContext } = await agentRun(session, 'run_report');
  // A porta avalizada lê com a visão de quem a avalizou, como na callable (#33).
  const isDoor = isReportDoor(door);
  const context = isDoor ? { ...agentContext, reader: undefined } : agentContext;
  const deps = queryDeps();
  // O container da chamada pelo MESMO caminho da callable de relatório (#107): o leitor do acesso —
  // com o teto dele — estreitado à escolha, e a porta só ao container que esse leitor vê.
  const workingContainer = await workingContainerChoice({
    tenantId: session.tenantId, container, person: agentReader(session), door: isDoor, schema, fetcher: deps.fetcher,
  });
  const outcome = await runReportQuery({
    spec, context, deps, prompts,
    series: { reports, snapshots: new FirestoreReportSnapshotRepository(getDb()) },
    rollups: new FirebaseRollupRepository(getDb()),
    ...(workingContainer ? { workingContainer } : {}),
  });
  if (!outcome.ok) return refuse(catalog, outcome.error, outcome.errorParams);
  // Com container pedido, a resposta diz qual DE FATO estreitou: `null` é o relatório inteiro.
  return { ok: true, value: workingContainer ? { ...outcome.value, container: outcome.container ?? null } : outcome.value };
};

/**
 * A PORTA do fluxo (#33): a mesma lista que `runWorkflow` e `runAction` cobram, sobre a INTERSEÇÃO do
 * agente. `null` quando passa; a recusa nomeia a primeira permissão que falta.
 */
const workflowDoorRefusal = (
  workflow: WorkflowDoor,
  session: AgentSession,
  catalog: MessageCatalog,
): AgentOperationOutcome | null => {
  const missing = workflowRunPermissions(workflow).find((permission) => !grants(session.permissions, permission));
  return missing ? refuse(catalog, '@core.access/permission.denied', { permission: missing }) : null;
};

/**
 * A automação é PUBLICADA, não executada — a mesma decisão da callable `runWorkflow`, e não uma
 * limitação deste caminho: levar as permissões no payload persistiria um retrato do acesso de alguém
 * dentro do barramento, e um retrato envelhece. `get_workflow_run` lê o desfecho depois.
 *
 * A IDENTIDADE vai junto, ao lado do payload: quem pediu é um fato que não envelhece, e é o que faz o
 * fluxo gravar o registro em nome do dono do token, com `via: 'agent'`.
 */
const startAgentWorkflow = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
  schema: SchemaContext,
): Promise<AgentOperationOutcome> => {
  const workflowId = asText(input.workflow);
  const definition = await getDI().getWorkflowDefinitionRepository().findByRef(session.tenantId, workflowId);
  if (!definition) return refuse(catalog, '@core.admin/processor.workflow-not-found');
  if (definition.eventName !== WORKFLOW_CALLED_EVENT) {
    return refuse(catalog, '@core.admin/processor.workflow-not-callable');
  }
  const doorRefusal = workflowDoorRefusal(definition, session, catalog);
  if (doorRefusal) return doorRefusal;

  const prepared = prepareParameters(definition.parameters, asRecord(input.params));

  if (input.dry_run === true) {
    // O ensaio NÃO recusa: ele é a pergunta "isto passaria?", e a resposta inclui o que não passa.
    return {
      ok: true,
      value: {
        dryRun: true,
        valid: prepared.ok,
        ...(prepared.ok ? { params: prepared.data } : {}),
        ...(!prepared.ok && prepared.kind === 'unknown'
          ? { unknownParams: prepared.unknown, acceptedParams: prepared.accepted }
          : {}),
        ...(!prepared.ok && prepared.kind === 'invalid' ? issueDetails(catalog, prepared.issues) : {}),
        ...(await previewAgentWorkflow(definition, schema, catalog)),
      },
    };
  }

  if (!prepared.ok) return refuseParameters(catalog, prepared);

  const eventId = await publishEvent(getDb(), session.tenantId, WORKFLOW_CALLED_EVENT, {
    __targetWorkflowId: workflowId,
    __callDepth: 1,
    ...prepared.data,
  }, toPublishedActor(await identifyActor(session.userId, 'agent', session.permissions)));
  return { ok: true, value: { eventId, status: 'STARTED' } };
};

const describeWorkflowOperation = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
  schema: SchemaContext,
): Promise<AgentOperationOutcome> => {
  const definition = await getDI().getWorkflowDefinitionRepository()
    .findByRef(session.tenantId, asText(input.workflow));
  // A de gatilho também é descrita: `callable: false` e o `trigger` dizem que ela não se inicia, e o
  // relógio responde "quando roda?" e "rodou?". Quem a tentar iniciar continua recusado em `run_workflow`.
  if (!definition) return refuse(catalog, '@core.admin/processor.workflow-not-found');
  // O fluxo restrito a quem não o pode executar não é descrito: a lista já o omite, e a descrição diria
  // ao agente como montar uma chamada que a porta recusaria.
  if (definition.eventName === WORKFLOW_CALLED_EVENT) {
    const doorRefusal = workflowDoorRefusal(definition, session, catalog);
    if (doorRefusal) return doorRefusal;
  }
  return { ok: true, value: await describeAgentWorkflow(definition, schema, catalog) };
};

const readAgentWorkflowRun = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
): Promise<AgentOperationOutcome> => {
  const eventId = asText(input.eventId);
  const executions = await getDI().getWorkflowExecutionRepository()
    .findByEventId(session.tenantId, eventId);

  // Sem execução E sem evento é um id que ninguém publicou — e "pending" para sempre faria o modelo
  // esperar por uma automação que nunca vai começar.
  if (executions.length === 0) {
    const event = await getDb().doc(`tenants/${session.tenantId}/workflow_events/${eventId}`).get();
    if (!event.exists) return refuse(catalog, '@core.access/agent.run.not-found', { eventId });
  }

  return {
    ok: true,
    value: {
      // Vazio não é "nada vai acontecer": a publicação e a execução são invocações diferentes, e
      // dizê-lo evita o modelo concluir que a automação falhou quando ela ainda não começou.
      pending: executions.length === 0,
      // `WAITING` não terminou: a MESMA execução retoma em `resumeAt`, no mesmo histórico.
      finished: executions.length > 0
        && executions.every((execution) => execution.status !== 'RUNNING' && execution.status !== 'WAITING'),
      runs: executions.map((execution) => ({
        id: execution.id,
        workflow: execution.workflowDefinitionId,
        status: execution.status,
        startedAt: execution.startedAt.toISOString(),
        ...(execution.finishedAt ? { finishedAt: execution.finishedAt.toISOString() } : {}),
        ...(execution.status === 'WAITING' && execution.resumeAt ? { resumeAt: execution.resumeAt.toISOString() } : {}),
        ...(seesExecutionDetail(session.permissions, session.userId, execution)
          ? {
            // O log do motor é escrito como REFERÊNCIA, e é aqui que ele vira frase. Sem isto o agente
            // receberia `@core.automation/condition.field.eval-failed` como explicação.
            log: execution.logs.map((entry) => ({
              level: entry.level,
              ...agentText(catalog, entry.message, entry.messageParams),
            })),
            outputs: execution.outputs,
          }
          : { detailWithheld: true }),
      })),
    },
  };
};

/** A ação roda em processo, e por isso ela — ao contrário da automação — devolve o desfecho. */
const runAgentAction = async (
  input: Record<string, unknown>,
  session: AgentSession,
  catalog: MessageCatalog,
): Promise<AgentOperationOutcome> => {
  const actionId = asText(input.action);
  const snapshot = await getDb().doc(`tenants/${session.tenantId}/actions/${actionId}`).get();
  if (!snapshot.exists) return refuse(catalog, '@core.automation/handler.action.not-found');

  const action = snapshot.data() as { key?: string; workflowId?: string; enabled?: boolean };
  if (action.enabled === false) return refuse(catalog, '@core.automation/handler.action.disabled');
  if (!action.workflowId) return refuse(catalog, '@core.automation/handler.action.no-workflow');

  const di = getDI();
  const target = await di.getWorkflowDefinitionRepository().findByRef(session.tenantId, action.workflowId);
  if (!target) return refuse(catalog, '@core.automation/handler.action.workflow-invalid');
  const doorRefusal = workflowDoorRefusal(target, session, catalog);
  if (doorRefusal) return doorRefusal;

  const system: Record<(typeof ACTION_SYSTEM_PARAMETERS)[number], unknown> = {
    action: action.key ?? '',
    source: 'agent',
    context: {},
    recordId: asText(input.recordId) || null,
    isNew: false,
  };
  // Os informados primeiro: os cinco do sistema são a última palavra, como em `runAction`.
  const prepared = prepareParameters(target.parameters, asRecord(input.params), system);
  if (!prepared.ok) return refuseParameters(catalog, prepared);

  await di.ensureWorkflowStepsRegistered();

  const result = await di.getRunCalledWorkflowUseCase().execute({
    tenantId: session.tenantId,
    targetWorkflowId: action.workflowId,
    params: { ...prepared.data, ...system },
    // A INTERSEÇÃO, e não o conjunto do usuário: é dela que `hasPermission(...)` responde dentro de
    // um Script ou de uma expressão da ação.
    actor: await identifyActor(session.userId, 'agent', session.permissions),
    callDepth: 1,
  });

  if (!result.found) return refuse(catalog, '@core.automation/handler.action.workflow-invalid');

  return {
    ok: true,
    value: {
      status: result.status,
      executionId: result.executionId,
      outputs: result.outputs ?? {},
    },
  };
};

export { officeScreens };

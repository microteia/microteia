import type { AssistantFilePart } from '../../../domain/schema/assistant/assistantFile';
import type {
  AssistantContextPart,
  AssistantConversationStatus,
  AssistantMessageRecord,
  AssistantPendingCall,
  AssistantStreamChunk,
} from '../../../domain/schema/assistant/assistantConversation';

/** A chave do trecho do assistente no dock — a mesma do manifest e do provedor do ⌘K. */
export const ASSISTANT_DOCK_PANEL_KEY = 'assistant';

/** O pedido que o ⌘K manda ao painel para começar uma conversa nova. */
export const ASSISTANT_NEW_CONVERSATION_INTENT = 'new-conversation';

export type AssistantToolStatus = 'running' | 'done' | 'failed' | 'declined' | 'stopped' | 'awaiting';

/** O que a conversa mostra, já desmontado em itens de tela. */
export type AssistantItem =
  /** `context`: a tela que acompanhou a pergunta, só quando não é a mesma da pergunta anterior. */
  | { kind: 'user'; id: string; text: string; files: AssistantFilePart[]; context?: AssistantContextPart }
  | { kind: 'assistant'; id: string; markdown: string; interrupted: boolean; streaming: boolean }
  | { kind: 'tool'; id: string; name: string; status: AssistantToolStatus; input: string }
  | { kind: 'summary'; id: string; markdown: string };

/** O que a pessoa mandou: o texto, os arquivos, ou os dois. */
export interface AssistantQuestion {
  text: string;
  files: AssistantFilePart[];
}

/**
 * O que chegou pelo stream e ainda não está nas mensagens gravadas.
 *
 * O texto vem em SEGMENTOS: o pedaço `saved` dá ao segmento corrente o `seq` com que ele foi gravado,
 * e ele continua na tela até o Firestore entregar aquela mensagem. Sem isso, o texto sumiria entre o
 * `saved` e o snapshot — um piscar a cada resposta.
 */
export interface AssistantDraft {
  segments: Array<{ seq: number | null; text: string }>;
  tools: Record<string, AssistantToolStatus>;
  /** A pergunta enviada, até ela aparecer gravada. */
  pendingUser: AssistantQuestion | null;
}

export const EMPTY_DRAFT: AssistantDraft = { segments: [], tools: {}, pendingUser: null };

export const applyAssistantChunk = (draft: AssistantDraft, chunk: AssistantStreamChunk): AssistantDraft => {
  switch (chunk.t) {
    case 'text': {
      const last = draft.segments[draft.segments.length - 1];
      if (last && last.seq === null) {
        return { ...draft, segments: [...draft.segments.slice(0, -1), { seq: null, text: last.text + chunk.d }] };
      }
      return { ...draft, segments: [...draft.segments, { seq: null, text: chunk.d }] };
    }
    case 'saved': {
      const last = draft.segments[draft.segments.length - 1];
      if (!last || last.seq !== null) return draft;
      return { ...draft, segments: [...draft.segments.slice(0, -1), { seq: chunk.seq, text: last.text }] };
    }
    case 'tool':
      return {
        ...draft,
        tools: {
          ...draft.tools,
          [chunk.id]: chunk.phase === 'start' ? 'running' : chunk.ok ? 'done' : 'failed',
        },
      };
    default:
      return draft;
  }
};

/** O nome do que estava aberto: a tela e, quando há, o registro. */
export const contextLabel = ({ screen, title }: { screen: string; title?: string }): string =>
  (title ? `${screen} · ${title}` : screen);

const textOf = (record: AssistantMessageRecord): string =>
  record.parts.flatMap((part) => (part.type === 'text' && part.text ? [part.text] : [])).join('\n');

const filesOf = (record: AssistantMessageRecord): AssistantFilePart[] =>
  record.parts.filter((part): part is AssistantFilePart => part.type === 'file');

/** A pergunta já gravada. Com arquivo, é pelo id dele: dez perguntas podem ter o mesmo texto, ou nenhum. */
const isQuestion = (record: AssistantMessageRecord, { text, files }: AssistantQuestion): boolean => {
  if (record.role !== 'user') return false;
  if (files.length > 0) return filesOf(record).some((file) => file.uploadId === files[0].uploadId);
  return record.parts.some((part) => part.type === 'text' && part.text === text);
};

const DECLINED_MARK = '"declined":true';
const STOPPED_MARK = '"stopped":true';

const resultStatus = (content: string, isError: boolean): AssistantToolStatus => {
  if (!isError) return 'done';
  if (content.includes(STOPPED_MARK)) return 'stopped';
  return content.includes(DECLINED_MARK) ? 'declined' : 'failed';
};

export const prettyInput = (input: Record<string, unknown>): string => {
  try {
    return JSON.stringify(input, null, 2);
  } catch {
    return '';
  }
};

export interface AssistantItemsInput {
  records: AssistantMessageRecord[];
  draft: AssistantDraft;
  status: AssistantConversationStatus;
  pendingCalls: AssistantPendingCall[];
  busy: boolean;
}

/**
 * As mensagens gravadas mais o rascunho do stream, como a tela as mostra: a pergunta, a resposta em
 * Markdown, cada ferramenta como um cartão com o estado dela, e o resumo de uma compactação.
 */
export const buildAssistantItems = ({ records, draft, status, pendingCalls, busy }: AssistantItemsInput): AssistantItem[] => {
  const results = new Map<string, AssistantToolStatus>();
  for (const record of records) {
    for (const part of record.parts) {
      if (part.type === 'tool_result') results.set(part.callId, resultStatus(part.content, part.isError));
    }
  }
  const awaiting = new Set(
    status === 'awaiting-approval' ? pendingCalls.filter((call) => call.needsApproval).map((call) => call.id) : [],
  );

  const items: AssistantItem[] = [];
  let shownContext = '';
  for (const record of records) {
    if (record.kind === 'summary') {
      items.push({ kind: 'summary', id: `s${record.seq}`, markdown: textOf(record) });
      continue;
    }
    if (record.role === 'user') {
      const text = textOf(record);
      const files = filesOf(record);
      // O resultado de uma ferramenta também vai como fala da pessoa, e aparece no cartão da ferramenta.
      if (!text && files.length === 0) continue;
      // Dez perguntas sobre o mesmo registro não repetem dez vezes o nome dele.
      const context = record.parts.find((part): part is AssistantContextPart => part.type === 'context');
      const contextKey = context ? `${context.collection}/${context.recordId ?? ''}` : '';
      items.push({
        kind: 'user',
        id: `${record.seq}-0`,
        text,
        files,
        ...(context && contextKey !== shownContext ? { context } : {}),
      });
      shownContext = contextKey;
      continue;
    }
    record.parts.forEach((part, index) => {
      const id = `${record.seq}-${index}`;
      if (part.type === 'text' && part.text) {
        items.push({ kind: 'assistant', id, markdown: part.text, interrupted: !!record.interrupted, streaming: false });
      } else if (part.type === 'tool_call') {
        const live = draft.tools[part.id];
        const toolStatus: AssistantToolStatus = results.get(part.id)
          ?? (awaiting.has(part.id) ? 'awaiting' : live ?? (busy ? 'running' : 'failed'));
        items.push({ kind: 'tool', id: part.id, name: part.name, status: toolStatus, input: prettyInput(part.input) });
      }
    });
  }

  const savedSeqs = new Set(records.map((record) => record.seq));
  const { pendingUser } = draft;
  if (pendingUser !== null && !records.some((record) => isQuestion(record, pendingUser))) {
    items.push({ kind: 'user', id: 'pending-user', ...pendingUser });
  }
  draft.segments.forEach((segment, index) => {
    if (!segment.text || (segment.seq !== null && savedSeqs.has(segment.seq))) return;
    items.push({
      kind: 'assistant',
      id: `draft-${index}`,
      markdown: segment.text,
      interrupted: false,
      streaming: segment.seq === null && busy,
    });
  });
  return items;
};

export type AssistantSlashCommand = 'new' | 'compact' | 'help';

export const ASSISTANT_SLASH_COMMANDS: readonly AssistantSlashCommand[] = ['new', 'compact', 'help'];

const ALIASES: Record<string, AssistantSlashCommand> = { new: 'new', clear: 'new', compact: 'compact', help: 'help' };

/**
 * `/new`, `/clear`, `/compact`, `/help`, ou o nome de uma skill (`/triar`, `/<dono>/triar`), que sai com
 * `command: null`: quem sabe quais existem é a tela. Devolve `null` quando o texto não é comando — inclusive uma
 * frase que só COMEÇA com barra e tem espaço depois ("/ ou -", "/triar só os de hoje"), que é pergunta.
 */
export const parseSlashCommand = (text: string): { command: AssistantSlashCommand | null; name: string } | null => {
  const trimmed = text.trim();
  const match = /^\/([a-z][a-z0-9.-]*(?:\/[a-z0-9-]+)?)$/i.exec(trimmed);
  if (!match) return null;
  const name = match[1].toLowerCase();
  return { command: ALIASES[name] ?? null, name };
};

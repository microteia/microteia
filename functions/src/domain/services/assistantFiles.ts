import type { ChatEvent, ChatMessage, ChatPart, ChatRequest } from '../repositories/IAIChatProviderService';
import type { IPdfTextExtractor } from '../repositories/IPdfTextExtractor';
import type { AssistantFilePart } from '../schema/assistant/assistantFile';
import type { AssistantPart } from '../schema/assistant/assistantConversation';
import { READ_DOCUMENT_PAGE_SEPARATOR, readableDocumentKind } from '../schema/documentRead';
import { pdfPageText } from '../schema/pdfText';

/**
 * O que vai ao modelo como ARQUIVO numa chamada, somado. Em base64 cresce um terço, e o menor teto de
 * requisição entre os provedores é 20 MB.
 */
export const CHAT_FILES_MAX_BYTES = 14 * 1024 * 1024;

/** A Anthropic recusa uma imagem acima de 5 MB já em base64. */
export const CHAT_IMAGE_MAX_BYTES = 3.5 * 1024 * 1024;

/**
 * Até aqui o PDF vai inteiro, e o modelo VÊ as páginas (assinatura, carimbo, tabela). Acima, vai só o texto:
 * cada página vista custa umas cinco vezes a página lida, e a conversa inteira é reenviada a cada passo.
 */
export const CHAT_PDF_MAX_PAGES = 20;

export const CHAT_TEXT_FILE_MAX_CHARS = 40_000;

/** O texto de todos os arquivos, somado. Perto de 25 mil tokens, reenviados a cada passo. */
export const CHAT_TEXT_FILES_MAX_CHARS = 100_000;

/** A marca que o prompt de sistema explica ao modelo — ver `ATTACHED_FILE_RULE`. */
export const ATTACHED_FILE_LABEL = 'Attached file';

/** O que aconteceu com um arquivo ao ser levado ao modelo. */
export type AssistantFileState = 'read' | 'gone' | 'unreadable' | 'left-out';

export interface PreparedFile {
  state: AssistantFileState;
  parts: ChatPart[];
}

export interface AssistantFileDeps {
  read: (uploadId: string) => Promise<Buffer | null>;
  pdf: IPdfTextExtractor;
  /** Os tipos que o provedor da conversa aceita ver. */
  fileTypes: readonly string[];
}

/**
 * O arquivo como o modelo o lê, sem o conteúdo: o nome e o id por que `attach_document` o encontra. O nome vai
 * entre aspas de JSON: é dado digitado por alguém, e uma quebra de linha ali não pode se passar por outra fala.
 */
export const fileNote = (file: AssistantFilePart, detail?: string): string =>
  `[${ATTACHED_FILE_LABEL}: ${JSON.stringify(file.name)}, uploadId ${file.uploadId}, ${file.contentType}, ${file.size} bytes`
  + `${detail ? `. ${detail}` : ''}]`;

const MAGIC: readonly { type: string; matches: (data: Buffer) => boolean }[] = [
  { type: 'image/jpeg', matches: (data) => data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) },
  { type: 'image/png', matches: (data) => data.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) },
  { type: 'image/gif', matches: (data) => data.subarray(0, 4).toString('latin1') === 'GIF8' },
  {
    type: 'image/webp',
    matches: (data) => data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP',
  },
  { type: 'application/pdf', matches: (data) => data.subarray(0, 5).toString('latin1') === '%PDF-' },
];

/**
 * O tipo pelo CONTEÚDO. O declarado vem do navegador, que o tira da extensão: um `.jpg` que é outra coisa faria
 * o provedor recusar a chamada inteira, e não só o arquivo.
 */
const contentTypeOf = (data: Buffer, declared: string): string => {
  const known = MAGIC.find((one) => one.matches(data));
  if (known) return known.type;
  return MAGIC.some((one) => one.type === declared) ? 'application/octet-stream' : declared;
};

/** O que ainda cabe na chamada. */
interface Room {
  bytes: number;
  chars: number;
}

const note = (file: AssistantFilePart, state: AssistantFileState, detail: string): PreparedFile =>
  ({ state, parts: [{ type: 'text', text: fileNote(file, detail) }] });

const leftOut = (file: AssistantFilePart): PreparedFile =>
  note(file, 'left-out', 'Not shown again, to make room for the newer files. Ask the person to send it again if you need it');

const asText = (file: AssistantFilePart, content: string, room: Room): PreparedFile => {
  if (Math.min(content.length, CHAT_TEXT_FILE_MAX_CHARS) > room.chars) return leftOut(file);
  const cut = content.length > CHAT_TEXT_FILE_MAX_CHARS;
  const detail = cut
    ? `Its text follows, cut after ${CHAT_TEXT_FILE_MAX_CHARS} of ${content.length} characters: say so when the answer depends on the rest`
    : 'Its text follows';
  return {
    state: 'read',
    parts: [
      { type: 'text', text: `${fileNote(file, detail)}\n${content.slice(0, CHAT_TEXT_FILE_MAX_CHARS)}\n[End of the file]` },
    ],
  };
};

const ONLY_ATTACH = 'You cannot see its content. It can still be attached to a record';

const unreadable = (file: AssistantFilePart, reason: string): PreparedFile => note(file, 'unreadable', `${reason}. ${ONLY_ATTACH}`);

const preparePdf = async (
  file: AssistantFilePart,
  data: Buffer,
  deps: AssistantFileDeps,
  room: Room,
): Promise<PreparedFile> => {
  let pdf;
  try {
    // Uma cópia: a biblioteca toma posse do que recebe, e o original ainda vai ao modelo.
    pdf = await deps.pdf.open(Uint8Array.from(data));
  } catch {
    return unreadable(file, 'The PDF is protected by a password or damaged');
  }
  try {
    if (pdf.pageCount <= CHAT_PDF_MAX_PAGES && data.length <= room.bytes && deps.fileTypes.includes('application/pdf')) {
      return {
        state: 'read',
        parts: [
          { type: 'text', text: fileNote(file, 'Its content follows') },
          { type: 'file', name: file.name, contentType: 'application/pdf', data: data.toString('base64') },
        ],
      };
    }
    let text = '';
    // Uma página a mais que o corte basta para dizer que cortou, sem montar o texto de mil.
    for (let page = 1; page <= pdf.pageCount && text.length <= CHAT_TEXT_FILE_MAX_CHARS; page += 1) {
      text += `${page > 1 ? READ_DOCUMENT_PAGE_SEPARATOR : ''}${pdfPageText(await pdf.pageItems(page), 'lines')}`;
    }
    if (text.trim() === '') return unreadable(file, `The PDF has ${pdf.pageCount} page(s) and no text, only images`);
    return asText(file, text, room);
  } finally {
    await pdf.close().catch(() => undefined);
  }
};

const prepareOne = async (file: AssistantFilePart, deps: AssistantFileDeps, room: Room): Promise<PreparedFile> => {
  const data = await deps.read(file.uploadId);
  if (!data) return note(file, 'gone', 'It was deleted: files are kept for a limited time. Ask the person to send it again if you need it');
  const contentType = contentTypeOf(data, file.contentType.toLowerCase());
  if (contentType === 'application/pdf') return preparePdf(file, data, deps, room);
  if (contentType.startsWith('image/') && deps.fileTypes.includes(contentType)) {
    if (data.length > CHAT_IMAGE_MAX_BYTES) return unreadable(file, 'The image is too large for this AI connection');
    if (data.length > room.bytes) return leftOut(file);
    return {
      state: 'read',
      parts: [
        { type: 'text', text: fileNote(file, 'Its content follows') },
        { type: 'file', name: file.name, contentType, data: data.toString('base64') },
      ],
    };
  }
  if (readableDocumentKind(contentType) === 'text' && !data.includes(0)) {
    return asText(file, data.toString('utf8').replace(/^\uFEFF/, ''), room);
  }
  return unreadable(file, 'This AI connection does not read this type of file');
};

/**
 * Cada arquivo da conversa na forma que o modelo recebe, do mais NOVO para o mais antigo: quando não cabem
 * todos, quem fica de fora é o de que a pessoa falou há mais tempo. Um de cada vez, porque cada um pode ter
 * 20 MB e a instância atende outras conversas.
 */
export const prepareFiles = async (
  files: readonly AssistantFilePart[],
  deps: AssistantFileDeps,
): Promise<Map<string, PreparedFile>> => {
  const prepared = new Map<string, PreparedFile>();
  const room: Room = { bytes: CHAT_FILES_MAX_BYTES, chars: CHAT_TEXT_FILES_MAX_CHARS };
  for (const file of [...files].reverse()) {
    if (prepared.has(file.uploadId)) continue;
    const one = await prepareOne(file, deps, room);
    prepared.set(file.uploadId, one);
    for (const part of one.parts) {
      if (part.type === 'file') room.bytes -= Buffer.byteLength(part.data, 'base64');
      else if (part.type === 'text' && one.state === 'read') room.chars -= part.text.length;
    }
  }
  return prepared;
};

export const filesOf = (records: readonly { parts: readonly AssistantPart[] }[]): AssistantFilePart[] =>
  records.flatMap((record) => record.parts.filter((part): part is AssistantFilePart => part.type === 'file'));

const carriesFiles = (messages: readonly ChatMessage[]): boolean =>
  messages.some((message) => message.parts.some((part) => part.type === 'file'));

const REFUSED_NOTE = '[The AI connection refused to read the content of the attached file. You cannot see it. It can still be attached to a record.]';

const withoutFiles = (request: ChatRequest): ChatRequest => ({
  ...request,
  messages: request.messages.map((message) => ({
    ...message,
    parts: message.parts.map((part): ChatPart => (part.type === 'file' ? { type: 'text', text: REFUSED_NOTE } : part)),
  })),
});

type Chat = (request: ChatRequest, signal: AbortSignal) => AsyncIterable<ChatEvent>;

/**
 * A conversa que sobrevive a um arquivo recusado. O provedor aceita imagem, e o MODELO da conexão não; ou o PDF
 * passa do teto dele. A recusa vem para a chamada inteira, e a conversa é reenviada a cada pergunta: sem isto,
 * uma foto a deixaria sem resposta para sempre. Só vale antes do primeiro pedaço — depois dele, a falha é outra.
 */
export const toleratingRefusedFiles = (
  chat: Chat,
  options: { isRefusal: (error: unknown) => boolean; onRefused: (error: unknown) => void },
): Chat => {
  let refused = false;
  return async function* tolerant(request, signal) {
    if (!carriesFiles(request.messages)) {
      yield* chat(request, signal);
      return;
    }
    if (!refused) {
      let started = false;
      try {
        for await (const event of chat(request, signal)) {
          started = true;
          yield event;
        }
        return;
      } catch (error) {
        if (started || signal.aborted || !options.isRefusal(error)) throw error;
        refused = true;
        // Avisado só quando a segunda tentativa responde: se ela também falha, o motivo não era o arquivo.
        let told = false;
        for await (const event of chat(withoutFiles(request), signal)) {
          if (!told) options.onRefused(error);
          told = true;
          yield event;
        }
        return;
      }
    }
    yield* chat(withoutFiles(request), signal);
  };
};

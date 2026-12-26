import type { IncomingHttpHeaders } from 'node:http';
import { KERNEL_VERSION } from '../../domain/schema/plugin/kernelVersion';
import type { JsonRpcRequest } from './mcpProtocol';
import { JSON_RPC_INVALID_PARAMS, MCP_PROTOCOL_VERSION, MCP_SERVER_NAME, rpcError } from './mcpProtocol';

/**
 * A revisão do MCP em que não há `initialize`: cada requisição diz a própria versão, no corpo e no
 * cabeçalho. É a que serve skills (#174).
 *
 * As duas eras convivem no mesmo endpoint, e quem decide é a REQUISIÇÃO, nunca uma sessão — o servidor
 * não guarda nenhuma. Um cliente antigo não percebe que a outra existe.
 */
export const MCP_MODERN_VERSION = '2026-07-28';

/** A última revisão com `initialize`. As revisões são datas ISO, e se comparam como texto. */
const LAST_LEGACY_VERSION = '2025-11-25';

export const SKILLS_EXTENSION = 'io.modelcontextprotocol/skills';

const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
const META_SERVER_INFO = 'io.modelcontextprotocol/serverInfo';

export const MCP_HEADER_MISMATCH = -32020;
export const MCP_UNSUPPORTED_VERSION = -32022;

/** Métodos que só existem na revisão nova: quem os chama é dela, mesmo que tenha esquecido o resto. */
const MODERN_METHODS: ReadonlySet<string> = new Set(['server/discover', 'skills/list', 'skills/get']);

/** O parâmetro que o cabeçalho `Mcp-Name` repete, por método. */
const NAMED_BY: Readonly<Record<string, string>> = { 'tools/call': 'name', 'resources/read': 'uri' };

const metaOf = (body: JsonRpcRequest): Record<string, unknown> => {
  const meta = body.params?._meta;
  return typeof meta === 'object' && meta !== null ? meta as Record<string, unknown> : {};
};

const headerOf = (headers: IncomingHttpHeaders, name: string): string | null => {
  const value = headers[name];
  return typeof value === 'string' ? value.trim() : null;
};

export const isModernRequest = (body: JsonRpcRequest, headers: IncomingHttpHeaders): boolean => {
  // `initialize` escolhe a era antiga por definição, diga o cabeçalho o que disser.
  if (body.method === 'initialize') return false;
  if (metaOf(body)[META_VERSION] !== undefined || MODERN_METHODS.has(body.method ?? '')) return true;
  const version = headerOf(headers, 'mcp-protocol-version');
  return version !== null && /^\d{4}-\d{2}-\d{2}$/.test(version) && version > LAST_LEGACY_VERSION;
};

/** Um valor que não cabe num cabeçalho vem em `=?base64?…?=`, e é comparado depois de decodificado. */
const decodeHeader = (value: string): string => {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value);
  return encoded === null ? value : Buffer.from(encoded[1], 'base64').toString('utf8');
};

export interface ModernRefusal {
  status: 400;
  body: Record<string, unknown>;
}

/**
 * O que a revisão nova manda conferir antes de olhar o método. Os cabeçalhos repetem o corpo para quem
 * roteia sem lê-lo, e a divergência é recusa: um intermediário teria decidido por um valor, e nós por outro.
 */
export const modernRefusal = (body: JsonRpcRequest, headers: IncomingHttpHeaders): ModernRefusal | null => {
  const refuse = (code: number, message: string, data?: Record<string, unknown>): ModernRefusal =>
    ({ status: 400, body: rpcError(body.id ?? null, code, message, data) });

  const meta = metaOf(body);
  const version = meta[META_VERSION];
  if (typeof version !== 'string') {
    return refuse(JSON_RPC_INVALID_PARAMS, `Missing params._meta["${META_VERSION}"].`);
  }

  const mismatch = (name: string, expected: string): ModernRefusal | null => {
    const raw = headerOf(headers, name.toLowerCase());
    if (raw === null) return refuse(MCP_HEADER_MISMATCH, `Header mismatch: ${name} is missing.`);
    return decodeHeader(raw) === expected
      ? null
      : refuse(MCP_HEADER_MISMATCH, `Header mismatch: ${name} does not match the request body.`);
  };

  const versionMismatch = mismatch('MCP-Protocol-Version', version);
  if (versionMismatch !== null) return versionMismatch;
  if (version !== MCP_MODERN_VERSION) {
    return refuse(MCP_UNSUPPORTED_VERSION, 'Unsupported protocol version', {
      supported: [MCP_MODERN_VERSION, MCP_PROTOCOL_VERSION],
      requested: version,
    });
  }
  if (typeof meta[META_CAPABILITIES] !== 'object' || meta[META_CAPABILITIES] === null) {
    return refuse(JSON_RPC_INVALID_PARAMS, `Missing params._meta["${META_CAPABILITIES}"].`);
  }

  const methodMismatch = mismatch('Mcp-Method', body.method ?? '');
  if (methodMismatch !== null) return methodMismatch;
  const named = body.params?.[NAMED_BY[body.method ?? ''] ?? ''];
  return typeof named === 'string' ? mismatch('Mcp-Name', named) : null;
};

/**
 * Por quanto tempo o cliente pode reusar a resposta. Ferramentas e capacidades só mudam com um deploy;
 * a skill muda quando a extensão é atualizada; e o recurso do escritório é dado vivo.
 */
export const MCP_TTL = { surface: 5 * 60_000, skills: 60_000, live: 0 } as const;

/**
 * O resultado na forma da revisão nova. `private` em tudo, mesmo no que hoje é igual para todos: a
 * resposta só existe depois de um token, e um cache compartilhado não tem o que fazer com ela.
 */
export const modernResult = (
  result: Record<string, unknown>,
  ttlMs?: number,
): Record<string, unknown> => ({
  resultType: 'complete',
  ...result,
  ...(ttlMs === undefined ? {} : { ttlMs, cacheScope: 'private' }),
  _meta: { [META_SERVER_INFO]: { name: MCP_SERVER_NAME, version: KERNEL_VERSION } },
});

export const discoverResult = (instructions?: string): Record<string, unknown> => ({
  supportedVersions: [MCP_MODERN_VERSION],
  capabilities: { tools: {}, resources: {}, extensions: { [SKILLS_EXTENSION]: {} } },
  ...(instructions === undefined ? {} : { instructions }),
});

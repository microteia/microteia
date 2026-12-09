import { describe, expect, it } from 'vitest';
import { renderDocument } from './renderDocument';
import { previewDocument } from './previewDocument';
import { agentMcp } from './agentMcp';
import { DOCUMENT_RENDER_TIMEOUT_SECONDS } from '../../domain/schema/document/documentTemplate';

interface Endpoint {
  availableMemoryMb?: unknown;
  timeoutSeconds?: unknown;
}

const endpointOf = (handler: unknown): Endpoint => (handler as { __endpoint: Endpoint }).__endpoint;

/**
 * As três portas que geram documento paginam a lista longa de um PDF (#129) por inteiro: com 512 MiB,
 * a instância cairia no meio de um arquivo de 10.000 linhas sem dizer nada a quem pediu.
 */
describe('as functions que geram documento', () => {
  const renderers = { renderDocument, previewDocument, agentMcp };

  it.each(Object.entries(renderers))('%s tem a memória e o tempo da lista longa', (_name, handler) => {
    const endpoint = endpointOf(handler);
    expect(endpoint.availableMemoryMb).toBe(1024);
    expect(endpoint.timeoutSeconds).toBe(DOCUMENT_RENDER_TIMEOUT_SECONDS);
  });
});

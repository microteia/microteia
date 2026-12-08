import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SCRIPT_VERSION_CONTENT_KEYS, WORKFLOW_VERSION_CONTENT_KEYS } from '../src/domain/schema/workflowVersion';

/**
 * A regra que protege a procedência de automações e Scripts (#124) repete à mão as chaves de CONTEÚDO —
 * a mudança nelas tem de levar a origem de edição, que tira a passagem pela trava por estado. Uma chave
 * nova no versionamento que faltasse ali deixaria mudar o comportamento da automação de pacote sem
 * perder a passagem.
 */
const rules = readFileSync(resolve(__dirname, '..', 'firestore.rules'), 'utf8');

const contentKeysOf = (match: string): string[] => {
  const start = rules.indexOf(`match /${match}/`);
  expect(start).toBeGreaterThan(-1);
  const block = rules.slice(start, rules.indexOf('allow delete', start));
  const list = /keepsArtifactProvenance\(\[([^\]]*)\]\)/.exec(block)?.[1] ?? '';
  return list.split(',').map((entry) => entry.trim().replace(/^'|'$/g, '')).filter(Boolean);
};

describe('procedência de automações e Scripts no firestore.rules', () => {
  it('as chaves de conteúdo da automação são as do versionamento', () => {
    expect(contentKeysOf('workflow_definitions').sort()).toEqual([...WORKFLOW_VERSION_CONTENT_KEYS].sort());
  });

  it('as chaves de conteúdo do Script são as do versionamento', () => {
    expect(contentKeysOf('scripts').sort()).toEqual([...SCRIPT_VERSION_CONTENT_KEYS].sort());
  });
});

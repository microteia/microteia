import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * A exclusão de um escritório (#121) apaga a árvore documento a documento, e cada documento apagado
 * dispara os gatilhos de `tenants/{tenantId}/…`. Todo gatilho desses pergunta antes se o escritório está
 * sendo excluído (`isOrganizationGone`) — sem isso, ele audita, recalcula ou publica para um escritório que
 * não vai existir, e pode recriar documentos dentro dele depois de apagado.
 *
 * O teste lê as fontes: um gatilho novo que esqueça a pergunta reprova aqui, e não na primeira exclusão.
 */
const HANDLERS = __dirname;

/** Gatilhos que delegam a pergunta a outro módulo — o módulo é que tem de fazê-la. */
const DELEGATES: Record<string, string> = {
  'workflow/onNoteChange.ts': 'workflow/publishChildRecordEvent.ts',
};

/** Gatilhos que CONTINUAM durante a exclusão, e por quê. */
const EXEMPT: Record<string, string> = {
  'extensionStats.ts': 'desconta a instalação em extension_stats, fora do escritório — a contagem tem de cair junto',
};

const GUARD = /isOrganization(Gone|Suspended)\(/;

/** O caminho do gatilho entre aspas OU num template — `tenants/{tenantId}/${COLECAO}/{id}` também é de escritório. */
const TENANT_TRIGGER = /document: ['`]tenants\/\{tenantId\}\//;

const sources = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sources(path);
  return name.endsWith('.ts') && !name.endsWith('.test.ts') ? [path] : [];
});

describe('gatilhos de escritório e a exclusão (#121)', () => {
  const tenantTriggers = sources(HANDLERS)
    .map((path) => relative(HANDLERS, path))
    .filter((file) => TENANT_TRIGGER.test(readFileSync(join(HANDLERS, file), 'utf8')));

  it('acha os gatilhos — a lista não pode sair vazia por um caminho errado', () => {
    expect(tenantTriggers.length).toBeGreaterThan(15);
  });

  it.each(tenantTriggers)('%s pergunta se o escritório está sendo excluído', (file) => {
    if (EXEMPT[file]) return;
    const guarded = DELEGATES[file] ?? file;
    expect(readFileSync(join(HANDLERS, guarded), 'utf8')).toMatch(GUARD);
  });
});

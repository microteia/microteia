import { describe, expect, it } from 'vitest';
import { installOrder } from './installOrder';

/**
 * A ordem que o `microteia-plugin order` entrega ao CI (#59): a do servidor, cortada em chamadas — com
 * mais pacotes do que cabem numa chamada, a biblioteca tem de ir numa chamada anterior à da consumidora.
 */

const file = (id: string, dependencies: string[] = []) => ({
  path: `dist/${id}.json`,
  content: JSON.stringify({
    manifest: { id, version: '1.0.0', dependencies: Object.fromEntries(dependencies.map((dep) => [dep, '^1.0.0'])) },
  }),
});

const paths = (result: ReturnType<typeof installOrder>) => (result.ok ? result.calls.map((call) => call.map((one) => one.path)) : result.problems);

describe('installOrder — a lista do CI já na ordem certa', () => {
  it('a dependência vem antes de quem depende dela, seja qual for a ordem dos arquivos', () => {
    const result = installOrder([file('com.acme.app', ['com.acme.lib']), file('com.acme.lib')]);
    expect(paths(result)).toEqual([['dist/com.acme.lib.json', 'dist/com.acme.app.json']]);
  });

  it('corta em chamadas do tamanho que a ferramenta aceita, sem pôr a consumidora antes da biblioteca', () => {
    const result = installOrder([
      file('com.acme.app', ['com.acme.lib']),
      file('com.acme.a'),
      file('com.acme.b'),
      file('com.acme.lib'),
    ], 2);
    expect(paths(result)).toEqual([
      ['dist/com.acme.a.json', 'dist/com.acme.b.json'],
      ['dist/com.acme.lib.json', 'dist/com.acme.app.json'],
    ]);
  });

  it('dependência fora da lista não pesa — já está instalada, ou o pacote entra pendente', () => {
    const result = installOrder([file('com.acme.app', ['com.microteia.brasil'])]);
    expect(result).toEqual({ ok: true, calls: [[{ path: 'dist/com.acme.app.json', id: 'com.acme.app', version: '1.0.0' }]] });
  });

  it('recusa o ciclo, nomeando as extensões', () => {
    const result = installOrder([file('com.acme.x', ['com.acme.y']), file('com.acme.y', ['com.acme.x']), file('com.acme.z')]);
    expect(result.ok).toBe(false);
    expect(paths(result)).toEqual(['com.acme.x, com.acme.y depend on each other - the platform refuses a dependency cycle.']);
  });

  it('recusa o mesmo id em dois arquivos e o arquivo que não é pacote', () => {
    const result = installOrder([
      file('com.acme.lib'),
      { path: 'dist/copy.json', content: file('com.acme.lib').content },
      { path: 'dist/notes.json', content: '{"hello":"world"}' },
      { path: 'dist/broken.json', content: '{' },
    ]);
    expect(paths(result)).toEqual([
      'dist/com.acme.lib.json and dist/copy.json are both com.acme.lib - keep one of them.',
      'dist/notes.json is not a built package (no manifest.id and manifest.version) - make it with microteia-plugin build.',
      'dist/broken.json is not JSON.',
    ]);
  });
});

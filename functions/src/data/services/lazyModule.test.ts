import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lazyModule } from './lazyModule';

/**
 * As bibliotecas que só um caso de uso precisa. Importadas no topo de um arquivo, elas iam para TODA
 * Cloud Function, porque o container de DI alcança todos os serviços: um gatilho que só grava auditoria
 * carregava 131 MiB, num serviço de 256 (#140). Agora entram por `lazyModule`, na hora do uso.
 */
const HEAVY = ['pdfmake', 'pdfkit', 'docx', 'docxtemplater', 'pizzip', 'html-to-text', 'mailparser', 'imapflow', 'nodemailer', 'web-push'];

const SRC = join(__dirname, '..', '..');

const sources = (dir: string): string[] => readdirSync(dir).flatMap((entry) => {
  const path = join(dir, entry);
  if (statSync(path).isDirectory()) return sources(path);
  return path.endsWith('.ts') && !path.endsWith('.test.ts') ? [path] : [];
});

/** Um import que o compilador mantém: não é `import type`, e traz valor da biblioteca. */
const eagerImport = (library: string): RegExp => new RegExp(
  String.raw`^\s*(?:import\s+(?!type\b)[^;]*?from\s*'${library}(?:/[^']*)?'|import\s+(?!type\b)\w+\s*=\s*require\('${library}'\)|export\s+import\b[^;]*require\('${library}'\))`,
  'm',
);

describe('as bibliotecas pesadas não são carregadas por quem não as usa (#140)', () => {
  it('nenhum arquivo do backend as importa no topo; o valor vem de lazyModule', () => {
    const offenders = sources(SRC).flatMap((file) => {
      const text = readFileSync(file, 'utf8');
      return HEAVY.filter((library) => eagerImport(library).test(text))
        .map((library) => `${relative(SRC, file)} → ${library}`);
    });
    expect(offenders).toEqual([]);
  });

  it('a regra reconhece as formas que o compilador mantém, e deixa passar o import de tipo', () => {
    expect(eagerImport('docx').test("import { Paragraph } from 'docx';")).toBe(true);
    expect(eagerImport('pdfmake').test("export import pdfmake = require('pdfmake');")).toBe(true);
    expect(eagerImport('pizzip').test("import PizZip = require('pizzip');")).toBe(true);
    expect(eagerImport('docx').test("import type { ParagraphChild } from 'docx';")).toBe(false);
    expect(eagerImport('pdfmake').test("import type { Content } from 'pdfmake/interfaces';")).toBe(false);
    expect(eagerImport('pizzip').test("import type PizZip = require('pizzip');")).toBe(false);
  });
});

describe('lazyModule', () => {
  it('carrega na primeira chamada, e uma vez só', () => {
    let loads = 0;
    const load = lazyModule(() => ({ id: (loads += 1) }));
    expect(loads).toBe(0);
    expect(load()).toBe(load());
    expect(loads).toBe(1);
  });
});

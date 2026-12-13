import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';
import { readdirSync } from 'node:fs';
import {
  MANUAL_PREREQUISITES,
  callableFunctionNames,
  compareVersions,
  declaredParametersIn,
  exportedFunctionNames,
  parseKernelVersion,
  parseOperationalHeartbeats,
  parseOperationalSignals,
} from './manifest.js';
import { repoRoot } from '../shared/paths.js';
import type { BackendParameter } from './manifest.js';

const read = (relative: string): string => readFileSync(join(repoRoot, relative), 'utf8');

/**
 * O manifesto declara quais Cloud Functions a instalação tem, e o Console deploya a partir dessa
 * lista. Se ela divergir do que `functions/src/index.ts` exporta, uma function nova
 * simplesmente não sobe na casa do cliente — o mesmo defeito que `scripts/deployLists.test.ts` já
 * pegou duas vezes do lado de cá, com `runAction` e `recomputeAggregatesOnEntityChange`.
 */
describe('manifesto do kernel', () => {
  it('enxerga as mesmas functions que o compilador do TypeScript', () => {
    const source = read('functions/src/index.ts');
    const file = ts.createSourceFile('index.ts', source, ts.ScriptTarget.ES2022);
    const fromCompiler = file.statements
      .filter(ts.isExportDeclaration)
      .flatMap((declaration) => (declaration.exportClause !== undefined && ts.isNamedExports(declaration.exportClause)
        ? declaration.exportClause.elements.map((element) => element.name.text)
        : []));

    expect(exportedFunctionNames(source)).toEqual(fromCompiler);
  });

  it('encontra as functions (guarda contra o parser silenciosamente vazio)', () => {
    expect(exportedFunctionNames(read('functions/src/index.ts')).length).toBeGreaterThan(20);
  });

  it('lê a versão do contrato do kernel', () => {
    const version = parseKernelVersion(read('src/domain/schema/plugin/kernelVersion.ts'));
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('falha em vez de inventar uma versão quando a constante some', () => {
    expect(() => parseKernelVersion('export const OUTRA_COISA = 1;')).toThrow();
  });
});

/**
 * As callables são as únicas functions que podem ser verificadas de fora, e as únicas em que a
 * permissão de invocação pública importa. Se a lista do manifesto ficar vazia por um parser que
 * deixou de casar, a verificação de alcance passa a "aprovar" toda instalação sem olhar nada.
 */
describe('pré-requisitos manuais', () => {
  /**
   * O que está aqui é o que TODA instalação precisa, sem exceção — e é por isso que a lista é fechada.
   *
   * O passo do Gmail já esteve nela. Ele saiu para o `manifest.backend.prerequisites` da extensão que o
   * exige, e depois saiu deste repositório junto com ela. Quem instala não tem o `ARCHITECTURE.md`, e um
   * pré-requisito no lugar errado é a única explicação de por que algo não funciona chegando à pessoa
   * errada: aqui ele apareceria para quem nunca vai receber intimação por e-mail.
   */
  it('nenhum pré-requisito do kernel é de um caso de uso particular', () => {
    const ids = MANUAL_PREREQUISITES.map((prerequisite) => prerequisite.id);
    expect(ids).not.toContain('gmail-integration');
    // A conferência é sobre o TEXTO também: um passo genérico que citasse uma credencial de terceiro
    // seria o mesmo defeito com outro nome.
    for (const prerequisite of MANUAL_PREREQUISITES) {
      expect(`${prerequisite.title} ${prerequisite.detail}`, prerequisite.id).not.toMatch(/GOOGLE_|Gmail/);
    }
  });

  it('o que sobrou é do kernel de verdade — o que toda instalação precisa', () => {
    expect(MANUAL_PREREQUISITES.map((prerequisite) => prerequisite.id)).toEqual([
      'billing', 'app-engine', 'firestore-location', 'storage-bucket', 'auth-provider', 'cpu-quota',
      'functions-invoker', 'portal-identity-signing', 'mail-inbound', 'audit-archive-bucket',
    ]);
  });

  /**
   * O TTL do Firestore é DECLARADO: `"ttl": true` num `fieldOverride` do `firestore.indexes.json`, e o
   * `firebase deploy --only firestore:indexes` que o `deploy` roda grava a política. O passo manual que
   * pedia "habilitar no console" mandava o escritório refazer à mão o que o deploy já tinha feito — e
   * cada TTL novo do kernel teria de lembrar de acrescentar mais uma linha aqui.
   */
  it('nenhum pré-requisito pede à mão o que o deploy de índices já declara', () => {
    for (const prerequisite of MANUAL_PREREQUISITES) {
      expect(`${prerequisite.title} ${prerequisite.detail}`, prerequisite.id).not.toMatch(/\bTTL\b/);
    }
  });
});

describe('callables no manifesto', () => {
  const sources = (): string[] => {
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
          found.push(readFileSync(path, 'utf8'));
        }
      }
    };
    walk(join(repoRoot, 'functions/src'));
    return found;
  };

  const callables = (): string[] =>
    [...new Set(sources().flatMap((source) => callableFunctionNames(source)))];

  // A lista é "o que o mundo de fora chama", e não "o que é `onCall`". O gatilho fica de fora porque
  // ninguém o alcança por URL; o `onRequest` entra porque a invocação pública decide se ele responde,
  // exatamente como decide para uma callable.
  it('distingue o que se chama de fora do que só um gatilho acorda', () => {
    const parsed = callableFunctionNames(
      "export const chamada = onCall({ region: 'x' }, () => 1);\n"
      + "export const gatilho = onDocumentWritten('a/{b}', () => 2);\n"
      + "export const web = onRequest(() => 3);\n"
      + "export const agendada = onSchedule('every day 03:00', () => 4);\n",
    );
    expect(parsed).toEqual(['chamada', 'web']);
  });

  it('o endpoint HTTP do agente entra na conferência de alcance', () => {
    expect(callables()).toContain('agentMcp');
  });

  it('encontra as callables reais do backend', () => {
    const names = callables();
    expect(names).toContain('getUserInfo');
    expect(names).toContain('runWorkflow');
    expect(names.length).toBeGreaterThan(10);
  });

  it('toda callable que o pacote vai verificar está entre as functions exportadas', () => {
    const exported = new Set(exportedFunctionNames(read('functions/src/index.ts')));
    const verified = callables().filter((name) => exported.has(name));
    expect(verified.length).toBeGreaterThan(10);
  });
});

/**
 * O `firebase-functions` valida os `defineString` GLOBALMENTE: um sem valor e sem default recusa o
 * deploy de TODAS as functions. Um `GOOGLE_GMAIL_TOPIC` ausente derrubou `callAIProxy` — duas coisas
 * que não se parecem. É por isso que a lista é derivada do código e não copiada de um template.
 */
describe('parâmetros do backend', () => {
  const functionSources = (): string[] => {
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
          found.push(readFileSync(path, 'utf8'));
        }
      }
    };
    walk(join(repoRoot, 'functions/src'));
    return found;
  };

  const declared = (): BackendParameter[] => {
    const found = new Map<string, BackendParameter>();
    for (const source of functionSources()) {
      for (const parameter of declaredParametersIn(source)) {
        if (!found.has(parameter.name) || parameter.required) found.set(parameter.name, parameter);
      }
    }
    return [...found.values()];
  };

  it('distingue quem tem default de quem não tem', () => {
    const parsed = declaredParametersIn(
      "defineString('SEM_DEFAULT');\ndefineString('COM_DEFAULT', { default: 'x' });",
    );
    expect(parsed).toEqual([
      { name: 'SEM_DEFAULT', required: true },
      { name: 'COM_DEFAULT', required: false },
    ]);
  });

  it('leva a descrição literal, que vira o comentário da linha no .env da instalação', () => {
    const parsed = declaredParametersIn([
      "defineString('A', { default: '', description: 'Bucket for x. See https://doc.microteia.com/#/audit' });",
      "defineString('B', {\n  default: '',\n  description: \"It\\'s quoted\",\n});",
      "defineString('C', { description: 'Built ' + 'from parts' });",
    ].join('\n'));
    expect(parsed).toEqual([
      { name: 'A', required: false, description: 'Bucket for x. See https://doc.microteia.com/#/audit' },
      { name: 'B', required: false, description: "It's quoted" },
      { name: 'C', required: true },
    ]);
  });

  /**
   * O kernel não declara parâmetro OBRIGATÓRIO, e isso é o estado CERTO — não uma lacuna. Os quatro que
   * existiam eram do Gmail, portanto da extensão de Pushes do Tribunal, e saíram junto com ela.
   *
   * O caso fica aqui em vez de ser apagado porque ele é a fronteira: um parâmetro obrigatório que
   * reaparecer neste repositório é uma credencial que TODA instalação passa a ter de preencher,
   * inclusive quem não usa a feature. O opcional é outra coisa — vazio, a feature fica desligada e nada
   * mais muda —, e mesmo assim cada um é listado aqui, para que entrar no kernel seja uma decisão vista.
   *
   * `AUDIT_ARCHIVE_BUCKET`: o bucket com retenção bloqueada do arquivo da Auditoria. Só quem precisa
   * guardar a trilha como prova o cria.
   *
   * `MAIL_INBOUND_DOMAIN` e `MAIL_INBOUND_SECRET`: a recepção de e-mail encaminhado. Só quem põe um
   * provedor de recepção na frente do domínio os preenche; sem eles, a caixa lida por IMAP continua.
   * `MAIL_INBOUND_SUFFIX` só serve a quem divide o domínio com outras instalações.
   *
   * `SELF_SERVICE_TENANTS` saiu daqui: se a conta nova ganha escritório é decisão do `SYSTEM`, em Gestão
   * de Acessos (`system/registration`), e não de quem instala — no `.env`, mudar exigia redeploy.
   */
  it('o kernel não declara parâmetro de backend obrigatório — e os opcionais são estes', () => {
    expect(declared().map(({ name, required }) => ({ name, required }))).toEqual([
      { name: 'AUDIT_ARCHIVE_BUCKET', required: false },
      { name: 'MAIL_INBOUND_DOMAIN', required: false },
      { name: 'MAIL_INBOUND_SUFFIX', required: false },
      { name: 'MAIL_INBOUND_SECRET', required: false },
    ]);
  });

  /**
   * A descrição é o comentário da linha no `.env.<projectId>` — o único texto que quem instala lê sobre a
   * variável. Um parâmetro do kernel sem ela, ou sem apontar para a documentação, nasce mudo lá.
   */
  it('todo parâmetro do kernel tem descrição literal apontando para a documentação', () => {
    const silent = declared().filter((parameter) => !parameter.description?.includes('https://doc.microteia.com/#/'));
    expect(silent.map((parameter) => parameter.name)).toEqual([]);
  });

  it('o .env.example do repositório documenta também os opcionais', () => {
    const template = readFileSync(join(repoRoot, 'functions/.env.example'), 'utf8');
    const missing = declared()
      .filter((parameter) => !new RegExp(`^#?\\s*${parameter.name}=`, 'm').test(template))
      .map((parameter) => parameter.name);

    expect(missing, `ausentes em functions/.env.example: ${missing.join(', ')}`).toEqual([]);
  });
});

/**
 * É esta comparação que decide se um pacote pode ser instalado pelo Console que o cliente tem. Errar
 * o sinal deixaria um Console velho instalar um pacote que ele não sabe montar — e a falha
 * apareceria como um deploy pela metade, não como uma recusa.
 */
describe('comparação de versão do Console', () => {
  it('ordena por major, minor e patch', () => {
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('2.0.0', '1.9.9')).toBeGreaterThan(0);
    expect(compareVersions('1.2.0', '1.10.0')).toBeLessThan(0);
    expect(compareVersions('1.0.1', '1.0.0')).toBeGreaterThan(0);
  });

  it('trata componente ausente como zero', () => {
    expect(compareVersions('1', '1.0.0')).toBe(0);
    expect(compareVersions('1.1', '1.0.9')).toBeGreaterThan(0);
  });
});

/**
 * O sinal operacional é o contrato do alerta da instalação (#137): o Console vigia o id que o manifesto
 * declara. Um id no catálogo que nenhum código emite prometeria um alerta que nunca dispara; um parser que
 * leia outra lista que não a do compilador mandaria para o Console ids que o kernel não conhece.
 */
describe('sinais operacionais no manifesto', () => {
  const CATALOG = 'functions/src/domain/services/operationalSignals.ts';

  const fromCompiler = (): string[] => {
    const file = ts.createSourceFile('operationalSignals.ts', read(CATALOG), ts.ScriptTarget.ES2022);
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || declaration.name.text !== 'OPERATIONAL_SIGNALS') continue;
        let initializer = declaration.initializer;
        while (initializer !== undefined && ts.isAsExpression(initializer)) initializer = initializer.expression;
        if (initializer !== undefined && ts.isArrayLiteralExpression(initializer)) {
          return initializer.elements.filter(ts.isStringLiteral).map((element) => element.text);
        }
      }
    }
    return [];
  };

  const emitters = (): string[] => {
    const found: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') && !path.endsWith(CATALOG)) {
          found.push(readFileSync(path, 'utf8'));
        }
      }
    };
    walk(join(repoRoot, 'functions/src'));
    return found;
  };

  it('lê a mesma lista que o compilador do TypeScript', () => {
    expect(fromCompiler().length).toBeGreaterThan(0);
    expect(parseOperationalSignals(read(CATALOG))).toEqual(fromCompiler());
  });

  it('todo sinal do catálogo é emitido por algum código do backend', () => {
    const sources = emitters();
    for (const signal of parseOperationalSignals(read(CATALOG))) {
      const emitted = sources.some((source) =>
        new RegExp(`operationalSignalLine\\(\\s*'${signal.replace(/\./g, '\\.')}'`).test(source));
      expect(emitted, signal).toBe(true);
    }
  });

  it('lê os batimentos que o compilador do TypeScript lê (#137, fase 4)', () => {
    const file = ts.createSourceFile('operationalSignals.ts', read(CATALOG), ts.ScriptTarget.ES2022);
    const literal: Array<{ function: string; withinMinutes: number }> = [];
    const visit = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'OPERATIONAL_HEARTBEATS') {
        let initializer = node.initializer;
        while (initializer !== undefined && ts.isAsExpression(initializer)) initializer = initializer.expression;
        if (initializer !== undefined && ts.isArrayLiteralExpression(initializer)) {
          for (const element of initializer.elements) {
            if (!ts.isObjectLiteralExpression(element)) continue;
            const value = (key: string) => element.properties
              .filter(ts.isPropertyAssignment)
              .find((property) => ts.isIdentifier(property.name) && property.name.text === key)?.initializer;
            const name = value('function');
            const minutes = value('withinMinutes');
            if (name && ts.isStringLiteral(name) && minutes && ts.isNumericLiteral(minutes)) {
              literal.push({ function: name.text, withinMinutes: Number(minutes.text) });
            }
          }
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    expect(literal.length).toBeGreaterThan(0);
    expect(parseOperationalHeartbeats(read(CATALOG))).toEqual(literal);
  });

  it('recusa catálogo ausente ou vazio em vez de empacotar sem sinais', () => {
    expect(() => parseOperationalSignals('export const OTHER = [];')).toThrow(/not found/);
    expect(() => parseOperationalSignals('export const OPERATIONAL_SIGNALS = [] as const;')).toThrow(/empty/);
  });
});

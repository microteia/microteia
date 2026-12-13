import { describe, expect, it } from 'vitest';
import {
  decideClaims,
  describeSharedAcrossVersions,
  disputedFunctions,
  otherVersionsSharing,
  sharedAcrossVersions,
} from './claimDecision.js';
import type { ClaimDecisionInput, DecidedClaim } from './claimDecision.js';

const copy = (tenantId: string, version: string, functions: string[], pluginId = 'com.acme.mail'): DecidedClaim => ({
  tenantId,
  pluginId,
  name: pluginId === 'com.acme.mail' ? 'Mail' : 'Other',
  version,
  backend: { functions },
});

const decide = (
  claims: DecidedClaim[],
  over: Partial<ClaimDecisionInput<DecidedClaim>> = {},
) => decideClaims({
  claims,
  deployable: new Set(['g']),
  forbidden: new Set(),
  misgatedOwners: new Set(),
  held: new Set(),
  ...over,
});

describe('decideClaims', () => {
  // O caso da issue: a v2 abandonou f1…f5, e a fonte presente é a da v2.
  it('versões diferentes: a nova sobe, a antiga sem fonte fica de fora sozinha (#144)', () => {
    const v2 = copy('t1', '2.0.0', ['g']);
    const v1 = copy('t2', '1.0.0', ['f1', 'f2', 'f3', 'f4', 'f5']);
    const decision = decide([v2, v1]);

    expect(decision.refusedPlugins.size).toBe(0);
    expect(decision.valid).toEqual([v2]);
    expect(decision.sourceless).toEqual([v1]);
    expect([...decision.unresolved]).toEqual(['f1', 'f2', 'f3', 'f4', 'f5'].map((name) => [name, 'com.acme.mail']));
  });

  // A garantia de que a mudança não mexe em quem está todo na mesma versão.
  it('mesma versão em todo escritório com function ausente: nada sobe, como antes', () => {
    const copies = [copy('t1', '1.0.0', ['g', 'h']), copy('t2', '1.0.0', ['g', 'h'])];
    const decision = decide(copies);

    expect(decision.valid).toEqual([]);
    expect(decision.sourceless).toEqual(copies);
    expect([...decision.unresolved.keys()]).toEqual(['g', 'h']);
  });

  // O defeito latente: só a mais nova contava, e a function só da anterior virava órfã do `--prune`.
  it('duas versões com fonte: as duas valem, e o nome só da anterior é desejado', () => {
    const v2 = copy('t1', '2.0.0', ['g']);
    const v1 = copy('t2', '1.0.0', ['g', 'old']);
    const decision = decide([v2, v1], { deployable: new Set(['g', 'old']) });

    expect(decision.valid).toEqual([v2, v1]);
    expect(decision.unresolved.size).toBe(0);
  });

  it('a mais nova sem fonte não derruba a anterior que tem', () => {
    const v2 = copy('t1', '2.0.0', ['h']);
    const v1 = copy('t2', '1.0.0', ['g']);
    const decision = decide([v2, v1]);

    expect(decision.valid).toEqual([v1]);
    expect(decision.sourceless).toEqual([v2]);
    expect([...decision.unresolved]).toEqual([['h', 'com.acme.mail']]);
  });

  it('o nome que uma cópia válida pede não fica "não resolvido" por a outra não ter fonte', () => {
    const v2 = copy('t1', '2.0.0', ['g']);
    const v1 = copy('t2', '1.0.0', ['g', 'f1']);
    expect([...decide([v2, v1]).unresolved]).toEqual([['f1', 'com.acme.mail']]);
  });

  it('nome da plataforma ou comum numa cópia antiga recusa a extensão inteira', () => {
    const v2 = copy('t1', '2.0.0', ['g']);
    const v1 = copy('t2', '1.0.0', ['g', 'platformFn']);
    const decision = decide([v2, v1], { deployable: new Set(['g', 'platformFn']), forbidden: new Set(['platformFn']) });

    expect([...decision.refusedPlugins]).toEqual(['com.acme.mail']);
    expect(decision.valid).toEqual([]);
    expect([...decision.unresolved.keys()]).toEqual(['g', 'platformFn']);
  });

  it('nome disputado por duas extensões recusa as duas', () => {
    const mail = copy('t1', '1.0.0', ['g']);
    const other = copy('t2', '1.0.0', ['g'], 'com.acme.other');
    const decision = decide([mail, other]);

    expect([...decision.refusedPlugins].sort()).toEqual(['com.acme.mail', 'com.acme.other']);
    expect(decision.valid).toEqual([]);
  });

  // A recusa é por identidade: um id que é prefixo de outro não pendura o outro.
  it('portão trocado e fonte retida recusam só a extensão citada', () => {
    const mail = copy('t1', '1.0.0', ['g']);
    const mailer = copy('t1', '1.0.0', ['h'], 'com.acme.mailer');
    const deployable = new Set(['g', 'h']);

    expect(decide([mail, mailer], { deployable, misgatedOwners: new Set(['com.acme.mail']) }).valid).toEqual([mailer]);
    expect(decide([mail, mailer], { deployable, held: new Set(['com.acme.mail']) }).valid).toEqual([mailer]);
  });
});

describe('disputedFunctions', () => {
  it('duas versões da MESMA extensão não disputam um nome', () => {
    expect(disputedFunctions([copy('t1', '2.0.0', ['g']), copy('t2', '1.0.0', ['g'])]).size).toBe(0);
  });
});

describe('sharedAcrossVersions', () => {
  it('o nome pedido por duas versões vira uma linha, com as versões e os escritórios', () => {
    const shared = sharedAcrossVersions([
      copy('t1', '2.0.0', ['xy']),
      copy('t3', '2.0.0', ['xy']),
      copy('t2', '1.0.0', ['xy', 'old']),
    ], new Set(['xy', 'old']));

    expect(shared).toEqual([{
      pluginId: 'com.acme.mail',
      name: 'Mail',
      function: 'xy',
      versions: [{ version: '2.0.0', organizations: 2 }, { version: '1.0.0', organizations: 1 }],
    }]);
    expect(describeSharedAcrossVersions(shared[0]))
      .toBe('"xy" of Mail: claimed by 2.0.0 (2 organization(s)), 1.0.0 (1 organization(s))');
  });

  it('mesma versão em todo escritório, nomes diferentes ou nome sem fonte: nenhum aviso', () => {
    expect(sharedAcrossVersions([copy('t1', '1.0.0', ['xy']), copy('t2', '1.0.0', ['xy'])], new Set(['xy']))).toEqual([]);
    expect(sharedAcrossVersions([copy('t1', '2.0.0', ['xy2']), copy('t2', '1.0.0', ['xy'])], new Set(['xy', 'xy2']))).toEqual([]);
    expect(sharedAcrossVersions([copy('t1', '2.0.0', ['xy']), copy('t2', '1.0.0', ['xy'])], new Set())).toEqual([]);
  });

  it('o mesmo nome em extensões diferentes não é assunto deste aviso', () => {
    expect(sharedAcrossVersions([
      copy('t1', '2.0.0', ['xy']),
      copy('t2', '1.0.0', ['xy'], 'com.acme.other'),
    ], new Set(['xy']))).toEqual([]);
  });
});

describe('otherVersionsSharing', () => {
  it('quem aprova vê as outras versões que vão rodar o código, só com os nomes em comum', () => {
    const v2 = copy('t1', '2.0.0', ['xy', 'new']);
    expect(otherVersionsSharing(v2, [v2, copy('t2', '1.0.0', ['xy', 'old']), copy('t3', '1.5.0', ['other'])]))
      .toEqual([{ version: '1.0.0', organizations: 1, functions: ['xy'] }]);
  });
});

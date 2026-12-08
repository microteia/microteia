import { describe, it, expect } from 'vitest';
import { runWorkflowRemove, runWorkflowUpsert } from './runWorkflowMutation';
import type { WorkflowMutationDeps } from './runWorkflowMutation';
import { FakeMutationRepository } from '../../../domain/repositories/fakeWorkflowMutationRepository';
import { RecordKeyTakenError } from '../../../domain/repositories/IWorkflowMutationRepository';
import type { RecordKeyMutation } from '../../../domain/repositories/IWorkflowMutationRepository';
import type { IScreenDefinitionProvider } from '../../../domain/repositories/IScreenDefinitionProvider';
import type { SchemaScreen } from '../../../domain/schema/pathResolver';
import type { UpsertSpec, RemoveSpec } from '../../../domain/schema/mutationSpec';
import type { WorkflowContext } from '../../../domain/entities/WorkflowContext';
import type { WorkflowEvent } from '../../../domain/entities/Workflow';
import { fakeScreenProvider } from '../../../domain/repositories/fakeScreenProvider';

/**
 * Pessoa vem de extensão: a tela declara a coleção inteira (`name`), e o escritório acrescenta o
 * que quiser (`apelido`). Para a gravação por automação as duas origens são a mesma coisa.
 */
const personsScreen: SchemaScreen = {
  id: 'pessoas',
  collection: 'persons',
  eventPrefix: 'person',
  titleSingular: 'Pessoa',
  titleFieldKey: 'name',
  fields: [
    { key: 'name', label: 'Nome', type: 'text', required: true, order: 0, origin: 'plugin' },
    { key: 'apelido', label: 'Apelido', type: 'text', required: false, order: 1, origin: 'design' },
  ],
};

const processosScreen: SchemaScreen = {
  id: 'processos',
  titleSingular: 'Processo',
  titleFieldKey: 'title',
  fields: [
    { key: 'title', label: 'Título', type: 'text', required: true, order: 0, origin: 'design' },
    { key: 'valor', label: 'Valor', type: 'number', required: false, order: 1, origin: 'design' },
  ],
};

// Contrato também vem de extensão, com a lista de opções que ela declara.
const contratosScreen: SchemaScreen = {
  id: 'contratos',
  collection: 'contracts',
  eventPrefix: 'contract',
  titleSingular: 'Contrato',
  titleFieldKey: 'title',
  fields: [
    { key: 'number', label: 'Número', type: 'text', required: true, order: 0, origin: 'plugin' },
    { key: 'title', label: 'Título', type: 'text', required: true, order: 1, origin: 'plugin' },
  ],
};

const screenProvider: IScreenDefinitionProvider = fakeScreenProvider(
  [personsScreen, processosScreen, contratosScreen],
  [{ collection: 'contractTypes', label: 'Contrato: Tipo' }],
);

const logger = { info: () => {}, warn: () => {}, error: () => {} };

const context = (): WorkflowContext => ({
  event: { id: 'e1', tenantId: 't1', name: 'contract.saved', payload: {}, timestamp: new Date() } as WorkflowEvent,
  outputs: {},
  variables: {},
  services: { logger, now: () => new Date() },
  logger,
  execution: { id: 'x1', workflowDefinitionId: 'w1', tenantId: 't1' },
});

const deps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
  mutationRepository: repo,
  screenProvider,
});

const upsert = (repo: FakeMutationRepository, spec: UpsertSpec) => runWorkflowUpsert(spec, context(), deps(repo));
const remove = (repo: FakeMutationRepository, spec: RemoveSpec) => runWorkflowRemove(spec, context(), deps(repo));

describe('runWorkflowUpsert', () => {
  it('inclui um registro em entidade fixa com campos do kernel e do tenant, todos na raiz', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await upsert(repo, {
      table: 'persons',
      data: { name: 'Ana', apelido: 'Aninha' },
    });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.created).toBe(true);
    const call = repo.createCalls[0];
    expect(call.tenantId).toBe('t1');
    expect(call.collection).toBe('persons');
    expect(call.data).toMatchObject({ name: 'Ana', apelido: 'Aninha', createdBy: 'workflow-engine' });
  });

  it('atualiza (merge) quando o id existe', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('persons', 'p1', { name: 'Antigo' });
    const outcome = await upsert(repo, { table: 'persons', id: 'p1', data: { name: 'Novo' } });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.created).toBe(false);
    expect(repo.updateCalls[0]).toMatchObject({ collection: 'persons', id: 'p1' });
    expect(repo.store.get('persons/p1')).toMatchObject({ name: 'Novo' });
  });

  it('grava numa tela do Form Design como em qualquer entidade: coleção própria, campos na raiz', () => {
    const repo = new FakeMutationRepository();
    return upsert(repo, { table: 'processos', data: { title: 'Caso X', valor: 10 } }).then((outcome) => {
      expect(outcome.ok).toBe(true);
      const call = repo.createCalls[0];
      expect(call.collection).toBe('processos');
      expect(call.data).toMatchObject({ title: 'Caso X', valor: 10 });
      // Nada de envelope nem de campo derivado: o documento tem só o que a tela declara.
      expect(call.data).not.toHaveProperty('values');
      expect(call.data).not.toHaveProperty('screenKey');
      expect(call.data).not.toHaveProperty('title2');
    });
  });

  it('grava valores de lista (lookup)', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await upsert(repo, { table: 'contractTypes', data: { key: 'servico', label: 'Serviço' } });

    expect(outcome.ok).toBe(true);
    expect(repo.createCalls[0].collection).toBe('contractTypes');
  });

  it('bloqueia gravação em entidades sensíveis (members, pushes, news)', async () => {
    const repo = new FakeMutationRepository();
    for (const table of ['members', 'pushes', 'news']) {
      const outcome = await upsert(repo, { table, data: { name: 'x' } });
      expect(outcome.ok).toBe(false);
    }
    expect(repo.createCalls).toHaveLength(0);
  });

  it('rejeita campos desconhecidos e campos gerenciados pelo sistema', async () => {
    const repo = new FakeMutationRepository();
    expect((await upsert(repo, { table: 'persons', data: { naoExiste: 'x' } })).ok).toBe(false);
    expect((await upsert(repo, { table: 'persons', data: { id: 'forjado' } })).ok).toBe(false);
    expect((await upsert(repo, { table: 'processos', data: { naoDeclarado: 'x' } })).ok).toBe(false);
    expect((await upsert(repo, { table: 'processos', data: { createdAt: 'forjado' } })).ok).toBe(false);
    expect(repo.createCalls).toHaveLength(0);
  });

  it('registra updatedBy do workflow ao atualizar', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('persons', 'p1', { name: 'Antigo' });
    await upsert(repo, { table: 'persons', id: 'p1', data: { name: 'Novo' } });
    expect(repo.updateCalls[0].data).toMatchObject({ name: 'Novo', updatedBy: 'workflow-engine' });
  });

  describe('autoria', () => {
    const withActor = (via: 'ui' | 'agent'): WorkflowContext => ({
      ...context(),
      actor: { userId: 'u-ana', name: 'Ana Souza', photoURL: 'https://foto/ana', via, permissions: [] },
    });

    it('com uma pessoa por trás, grava o uid, o nome efetivo, a foto e por onde veio — como o formulário', async () => {
      const repo = new FakeMutationRepository();
      await runWorkflowUpsert({ table: 'persons', data: { name: 'Bia' } }, withActor('ui'), deps(repo));
      expect(repo.createCalls[0].data).toMatchObject({
        createdBy: 'u-ana',
        createdByName: 'Ana Souza',
        createdByPhotoURL: 'https://foto/ana',
        createdVia: 'ui',
        updatedBy: 'u-ana',
        updatedByName: 'Ana Souza',
        updatedVia: 'ui',
      });
    });

    it('pelo agente, o autor continua sendo a pessoa e o `via` diz que foi o agente', async () => {
      const repo = new FakeMutationRepository();
      repo.seed('persons', 'p1', { name: 'Antigo', createdBy: 'u-x', createdVia: 'ui' });
      await runWorkflowUpsert({ table: 'persons', id: 'p1', data: { name: 'Novo' } }, withActor('agent'), deps(repo));
      const written = repo.updateCalls[0].data ?? {};
      expect(written).toMatchObject({ updatedBy: 'u-ana', updatedByName: 'Ana Souza', updatedVia: 'agent' });
      expect(written).not.toHaveProperty('createdBy');
      expect(written).not.toHaveProperty('createdVia');
    });

    it('sem pessoa, o autor é o motor e o `via` é automation — sem nome nenhum inventado', async () => {
      const repo = new FakeMutationRepository();
      await upsert(repo, { table: 'persons', data: { name: 'Bia' } });
      const created = repo.createCalls[0].data ?? {};
      expect(created).toMatchObject({ createdBy: 'workflow-engine', createdVia: 'automation', updatedVia: 'automation' });
      expect(created).not.toHaveProperty('createdByName');
      expect(created).not.toHaveProperty('updatedByName');
    });

    it('sem pessoa, a atualização APAGA o nome de quem editou antes, em vez de deixá-lo ao lado do motor', async () => {
      const repo = new FakeMutationRepository();
      repo.seed('persons', 'p1', { name: 'Antigo', updatedBy: 'u-ana', updatedByName: 'Ana Souza' });
      await upsert(repo, { table: 'persons', id: 'p1', data: { name: 'Novo' } });
      expect(repo.store.get('persons/p1')).toMatchObject({
        updatedBy: 'workflow-engine',
        updatedByName: null,
        updatedVia: 'automation',
      });
    });

    it('o dado do fluxo não forja o autor: createdBy, createdByName e createdVia são recusados', async () => {
      const repo = new FakeMutationRepository();
      for (const field of ['createdBy', 'createdByName', 'createdVia', 'updatedVia']) {
        const outcome = await runWorkflowUpsert(
          { table: 'persons', data: { name: 'Bia', [field]: 'forjado' } },
          withActor('ui'),
          deps(repo),
        );
        expect(outcome.ok).toBe(false);
      }
      expect(repo.createCalls).toHaveLength(0);
    });

    it('com ignoreUnwritableFields, o campo forjado é descartado e o carimbo verdadeiro prevalece', async () => {
      const repo = new FakeMutationRepository();
      await runWorkflowUpsert(
        { table: 'persons', data: { name: 'Bia', createdBy: 'forjado', createdVia: 'agent', createdByName: 'X' } },
        withActor('ui'),
        deps(repo),
        { ignoreUnwritableFields: true },
      );
      expect(repo.createCalls[0].data).toMatchObject({ createdBy: 'u-ana', createdByName: 'Ana Souza', createdVia: 'ui' });
    });

    describe('a identidade que o convidado do portal provou — `portalVerified`', () => {
      const verified = { provider: 'citizen', claim: { name: 'nationalId', value: '12345678900' }, level: 'gold' };
      const guest = (identity?: typeof verified): WorkflowContext => ({
        ...context(),
        actor: {
          userId: 'portal-id-x', name: 'Bia', photoURL: '', via: 'portal', permissions: [],
          ...(identity ? { verified: identity } : {}),
        },
      });

      it('a gravação pelo portal carimba o provedor, a claim e o nível', async () => {
        const repo = new FakeMutationRepository();
        await runWorkflowUpsert({ table: 'persons', data: { name: 'Bia' } }, guest(verified), deps(repo));
        expect(repo.createCalls[0].data).toMatchObject({ createdVia: 'portal', portalVerified: verified });
      });

      it('o convidado do link de e-mail APAGA a prova da gravação anterior — ela não é dele', async () => {
        const repo = new FakeMutationRepository();
        repo.seed('persons', 'p1', { name: 'Antigo', portalVerified: verified });
        await runWorkflowUpsert({ table: 'persons', id: 'p1', data: { name: 'Novo' } }, guest(), deps(repo));
        expect(repo.store.get('persons/p1')).toMatchObject({ updatedVia: 'portal', portalVerified: null });
      });

      it('as outras portas não tocam o campo: ele fala da última gravação feita pelo portal', async () => {
        const repo = new FakeMutationRepository();
        repo.seed('persons', 'p1', { name: 'Antigo', portalVerified: verified });
        await runWorkflowUpsert({ table: 'persons', id: 'p1', data: { name: 'Novo' } }, withActor('ui'), deps(repo));
        expect(repo.updateCalls[0].data).not.toHaveProperty('portalVerified');
        await upsert(repo, { table: 'persons', id: 'p1', data: { name: 'Outro' } });
        expect(repo.store.get('persons/p1')).toMatchObject({ portalVerified: verified });
      });

      it('nenhum fluxo forja a prova', async () => {
        const repo = new FakeMutationRepository();
        const outcome = await runWorkflowUpsert(
          { table: 'persons', data: { name: 'Bia', portalVerified: verified } },
          withActor('ui'),
          deps(repo),
        );
        expect(outcome.ok).toBe(false);
      });
    });
  });

  it('com ignoreUnwritableFields, descarta campos reservados/desconhecidos em vez de falhar', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('persons', 'p1', { name: 'Antigo' });
    const outcome = await runWorkflowUpsert(
      {
        table: 'persons',
        id: 'p1',
        data: {
          name: 'Novo',
          createdAt: 'x',
          updatedAt: 'y',
          createdBy: 'alguém',
          title: 'z',
          naoExiste: 'w',
        },
      },
      context(),
      deps(repo),
      { ignoreUnwritableFields: true },
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.created).toBe(false);
    const written = repo.updateCalls[0].data ?? {};
    expect(written).toMatchObject({ name: 'Novo', updatedBy: 'workflow-engine' });
    expect(written).not.toHaveProperty('createdAt');
    expect(written).not.toHaveProperty('createdBy');
    expect(written).not.toHaveProperty('title');
    expect(written).not.toHaveProperty('naoExiste');
  });

  it('avisa no log quais campos foram descartados por ignoreUnwritableFields', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('persons', 'p1', { name: 'Antigo' });
    const warnings: { message: string; params?: Record<string, string> }[] = [];
    const capturing = context();
    capturing.logger = {
      info: () => {},
      warn: (message: string, params?: Record<string, string>) => warnings.push({ message, params }),
      error: () => {},
    };

    await runWorkflowUpsert(
      { table: 'persons', id: 'p1', data: { name: 'Novo', createdBy: 'alguém', naoExiste: 'w' } },
      capturing,
      deps(repo),
      { ignoreUnwritableFields: true },
    );

    // A mensagem é REFERÊNCIA; o que muda por execução viaja nos params. O campo descartado vem em
    // `label` e o MOTIVO em `reason`, também como referência — colado numa frase ele apareceria
    // cru na tela, que foi o defeito que este formato desfaz.
    expect(warnings).toHaveLength(1);
    expect(warnings[0].message).toBe('@core.automation/mutation.upsert.unwritable-ignored');
    expect(warnings[0].params?.table).toBe('persons');
    expect(warnings[0].params?.count).toBe('2');
    expect(warnings[0].params?.label).toBe('createdBy');
    expect(warnings[0].params?.reason).toBe('@core.automation/mutation.path.system-managed');
    expect(warnings[0].params?.detail).toBe('@core.records/field.issue-more');
    expect(warnings[0].params?.others).toBe('1');
  });

  it('não avisa quando todos os campos são graváveis', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('persons', 'p1', { name: 'Antigo' });
    const warnings: string[] = [];
    const capturing = context();
    capturing.logger = { info: () => {}, warn: (m: string) => warnings.push(m), error: () => {} };

    await runWorkflowUpsert(
      { table: 'persons', id: 'p1', data: { name: 'Novo' } },
      capturing,
      deps(repo),
      { ignoreUnwritableFields: true },
    );

    expect(warnings).toHaveLength(0);
  });

  it('grava title em entidades nativas que o têm como campo próprio', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('contracts', 'c1', { title: 'Antigo' });
    const outcome = await runWorkflowUpsert(
      { table: 'contracts', id: 'c1', data: { title: 'Novo título' } },
      context(),
      deps(repo),
      { ignoreUnwritableFields: true },
    );

    expect(outcome.ok).toBe(true);
    expect(repo.updateCalls[0].data).toMatchObject({ title: 'Novo título' });
  });

  it('um id de outra tela simplesmente não existe na coleção — a gravação cria o registro', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('outra', 'r1', { title: 'De outra tela' });
    const outcome = await upsert(repo, { table: 'processos', id: 'r1', data: { title: 'X' } });
    expect(outcome.ok).toBe(true);
    expect(repo.createCalls[0].collection).toBe('processos');
    expect(repo.store.get('outra/r1')).toMatchObject({ title: 'De outra tela' });
  });

  it('com updateOnly, um id que não existe é recusado — não nasce registro nenhum', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert(
      { table: 'processos', id: 'apagado', data: { title: 'X' } },
      context(),
      deps(repo),
      { updateOnly: true },
    );
    expect(outcome).toEqual({ ok: false, error: '@core.automation/mutation.upsert.not-found' });
    expect(repo.createCalls).toHaveLength(0);

    repo.seed('processos', 'r1', { title: 'Antes' });
    const updated = await runWorkflowUpsert({ table: 'processos', id: 'r1', data: { title: 'Depois' } }, context(), deps(repo), { updateOnly: true });
    expect(updated.ok).toBe(true);
  });
});

describe('runWorkflowRemove', () => {
  it('exclui apenas o registro informado', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('persons', 'p1', { name: 'Ana' });
    const outcome = await remove(repo, { table: 'persons', id: 'p1' });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.removed).toBe(true);
    expect(repo.deleteCalls[0]).toMatchObject({ tenantId: 't1', collection: 'persons', id: 'p1' });
    expect(repo.store.has('persons/p1')).toBe(false);
  });

  it('retorna removed=false quando o registro não existe', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await remove(repo, { table: 'persons', id: 'zzz' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.removed).toBe(false);
    expect(repo.deleteCalls).toHaveLength(0);
  });

  it('não alcança registro de outra tela: a coleção isola por construção', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('outra', 'r1', { title: 'De outra tela' });
    const outcome = await remove(repo, { table: 'processos', id: 'r1' });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.removed).toBe(false);
    expect(repo.deleteCalls).toHaveLength(0);
    expect(repo.store.has('outra/r1')).toBe(true);
  });

  it('bloqueia exclusão em entidades sensíveis', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await remove(repo, { table: 'members', id: 'm1' });
    expect(outcome.ok).toBe(false);
  });
});

/**
 * A automação passa pelo MESMO portão de chave que o formulário. É o ponto da implementação em que
 * mais valia errar: uma unicidade que o `UpsertStep` fura não é unicidade — só um aviso no front.
 */
describe('chaves de registro na gravação por automação', () => {
  const keyedScreen: SchemaScreen = {
    id: 'produtos',
    titleSingular: 'Produto',
    titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: true, order: 0, origin: 'design' },
      { key: 'sku', label: 'SKU', type: 'text', required: false, order: 1, origin: 'design' },
      { key: 'linha', label: 'Linha', type: 'text', required: false, order: 2, origin: 'design' },
    ],
    keys: [
      { name: 'sku', kind: 'unique', fields: ['sku'], normalize: { caseInsensitive: true } },
      { name: 'linha-nome', kind: 'unique', fields: ['linha', 'nome'] },
    ],
  };

  const keyedDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([keyedScreen]),
  });

  const upsert = (data: Record<string, unknown>, id?: string): UpsertSpec =>
    ({ table: 'produtos', data, ...(id ? { id } : {}) }) as UpsertSpec;

  it('grava reservando as chaves e carimba no registro o que o sustenta', async () => {
    const repo = new FakeMutationRepository();
    const result = await runWorkflowUpsert(
      upsert({ nome: 'Cadeira', sku: 'AB-1', linha: 'casa' }),
      context(),
      keyedDeps(repo),
    );
    expect(result.ok).toBe(true);
    expect([...repo.keys.keys()].sort()).toEqual(['produtos|linha-nome|casa|Cadeira', 'produtos|sku|ab-1']);
    const stored = repo.store.get('produtos/gen-1') as Record<string, unknown>;
    expect(stored.keyRefs).toEqual({
      sku: 'produtos|sku|ab-1',
      'linha-nome': 'produtos|linha-nome|casa|Cadeira',
    });
  });

  it('recusa a segunda gravação com o mesmo valor, e diz qual chave e qual valor', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert(upsert({ nome: 'A', sku: 'AB-1' }), context(), keyedDeps(repo));
    const result = await runWorkflowUpsert(upsert({ nome: 'B', sku: 'AB-1' }), context(), keyedDeps(repo));
    expect(result.ok).toBe(false);
    expect(result).toMatchObject({
      error: '@core.automation/mutation.upsert.key-conflict',
      errorParams: { key: 'sku', value: 'ab-1' },
    });
  });

  describe('a mensagem que a chave declara (#67)', () => {
    const messagedScreen: SchemaScreen = {
      ...keyedScreen,
      keys: [
        { name: 'sku', kind: 'unique', fields: ['sku'], normalize: { caseInsensitive: true }, message: '@acme.shop/sku.taken' },
        { name: 'linha-nome', kind: 'unique', fields: ['linha', 'nome'], message: '@acme.shop/line-name.taken' },
      ],
    };
    const messagedDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
      mutationRepository: repo,
      screenProvider: fakeScreenProvider([messagedScreen]),
    });

    /** Como a transação do Firestore: a recusa não diz qual reserva existia, e o repositório nomeia a primeira. */
    class FirstReservationBlamed extends FakeMutationRepository {
      override async create(
        tenantId: string,
        collection: string,
        data: Record<string, unknown>,
        id?: string,
        keys?: RecordKeyMutation,
      ) {
        try {
          return await super.create(tenantId, collection, data, id, keys);
        } catch (error) {
          const first = keys?.create[0];
          if (error instanceof RecordKeyTakenError && first) throw new RecordKeyTakenError(first.keyName, first.values);
          throw error;
        }
      }
    }

    it('recusa com a mensagem declarada, mantendo a chave e o valor como parâmetros', async () => {
      const repo = new FakeMutationRepository();
      await runWorkflowUpsert(upsert({ nome: 'A', sku: 'AB-1' }), context(), messagedDeps(repo));
      const result = await runWorkflowUpsert(upsert({ nome: 'B', sku: 'AB-1' }), context(), messagedDeps(repo));
      expect(result).toMatchObject({ ok: false, error: '@acme.shop/sku.taken', errorParams: { key: 'sku', value: 'ab-1' } });
    });

    it('a simulação (dryRun) recusa com a mesma mensagem', async () => {
      const repo = new FakeMutationRepository();
      await runWorkflowUpsert(upsert({ nome: 'A', sku: 'AB-1' }), context(), messagedDeps(repo));
      const result = await runWorkflowUpsert(upsert({ nome: 'B', sku: 'AB-1' }), context(), messagedDeps(repo), { dryRun: true });
      expect(result).toMatchObject({ ok: false, error: '@acme.shop/sku.taken' });
    });

    it('com duas chaves, a mensagem é a da chave que de fato colidiu, mesmo que a recusa nomeie a primeira', async () => {
      const repo = new FirstReservationBlamed();
      await runWorkflowUpsert(upsert({ nome: 'Cadeira', sku: 'AB-1', linha: 'casa' }), context(), messagedDeps(repo));
      const result = await runWorkflowUpsert(upsert({ nome: 'Cadeira', sku: 'XY-9', linha: 'casa' }), context(), messagedDeps(repo));
      expect(result).toMatchObject({
        ok: false,
        error: '@acme.shop/line-name.taken',
        errorParams: { key: 'linha-nome', value: 'casa + Cadeira' },
      });
    });

    it('sem mensagem declarada, continua a recusa do núcleo', async () => {
      const repo = new FakeMutationRepository();
      await runWorkflowUpsert(upsert({ nome: 'A', sku: 'AB-1' }), context(), keyedDeps(repo));
      const result = await runWorkflowUpsert(upsert({ nome: 'B', sku: 'AB-1' }), context(), keyedDeps(repo));
      expect(result).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.key-conflict' });
    });
  });

  it('recusa a duplicata que só difere na CAIXA, porque a chave declarou a comparação', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert(upsert({ nome: 'A', sku: 'ab-1' }), context(), keyedDeps(repo));
    const result = await runWorkflowUpsert(upsert({ nome: 'B', sku: 'AB-1' }), context(), keyedDeps(repo));
    expect(result.ok).toBe(false);
  });

  it('o registro NÃO é gravado quando a reserva falha — a recusa é do lote inteiro', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert(upsert({ nome: 'A', sku: 'AB-1' }), context(), keyedDeps(repo));
    const before = repo.store.size;
    await runWorkflowUpsert(upsert({ nome: 'B', sku: 'AB-1' }), context(), keyedDeps(repo));
    expect(repo.store.size).toBe(before);
  });

  it('regravar o MESMO registro com o mesmo valor não conflita consigo mesmo', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert(upsert({ nome: 'A', sku: 'AB-1' }, 'p1'), context(), keyedDeps(repo));
    const again = await runWorkflowUpsert(
      upsert({ nome: 'A2', sku: 'AB-1' }, 'p1'),
      context(),
      keyedDeps(repo),
    );
    expect(again.ok).toBe(true);
  });

  it('trocar o valor solta a reserva antiga e o valor volta a ficar livre', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert(upsert({ nome: 'A', sku: 'AB-1' }, 'p1'), context(), keyedDeps(repo));
    await runWorkflowUpsert(upsert({ sku: 'AB-2' }, 'p1'), context(), keyedDeps(repo));
    expect([...repo.keys.keys()]).toContain('produtos|sku|ab-2');
    expect([...repo.keys.keys()]).not.toContain('produtos|sku|ab-1');

    const outro = await runWorkflowUpsert(upsert({ nome: 'B', sku: 'AB-1' }), context(), keyedDeps(repo));
    expect(outro.ok).toBe(true);
  });

  it('um upsert PARCIAL de chave composta a reconstitui do registro gravado', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert(
      upsert({ nome: 'Cadeira', linha: 'casa' }, 'p1'),
      context(),
      keyedDeps(repo),
    );
    // Só `linha` chega no segundo upsert: sem a mescla com o existente, `nome` iria vazio e a chave
    // composta não reservaria nada.
    await runWorkflowUpsert(upsert({ linha: 'escritorio' }, 'p1'), context(), keyedDeps(repo));
    expect([...repo.keys.keys()]).toContain('produtos|linha-nome|escritorio|Cadeira');
    expect([...repo.keys.keys()]).not.toContain('produtos|linha-nome|casa|Cadeira');
  });

  it('a chave esparsa sem valor não reserva nada, e dois registros vazios convivem', async () => {
    const repo = new FakeMutationRepository();
    const um = await runWorkflowUpsert(upsert({ nome: 'A' }), context(), keyedDeps(repo));
    const dois = await runWorkflowUpsert(upsert({ nome: 'B' }), context(), keyedDeps(repo));
    expect(um.ok && dois.ok).toBe(true);
    expect(repo.keys.size).toBe(0);
  });

  it('a chave OBRIGATÓRIA sem valor recusa a gravação em vez de deixar passar', async () => {
    const repo = new FakeMutationRepository();
    const strict: SchemaScreen = {
      ...keyedScreen,
      keys: [{ name: 'sku', kind: 'unique', fields: ['sku'], sparse: false }],
    };
    const result = await runWorkflowUpsert(
      upsert({ nome: 'A' }),
      context(),
      { mutationRepository: repo, screenProvider: fakeScreenProvider([strict]) },
    );
    expect(result).toMatchObject({
      error: '@core.automation/mutation.upsert.key-required',
      errorParams: { key: 'sku' },
    });
    expect(repo.store.size).toBe(0);
  });

  it('excluir solta as reservas, e o valor volta a poder ser usado', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert(upsert({ nome: 'A', sku: 'AB-1' }, 'p1'), context(), keyedDeps(repo));
    const removed = await runWorkflowRemove(
      { table: 'produtos', id: 'p1' } as RemoveSpec,
      context(),
      keyedDeps(repo),
    );
    expect(removed.ok).toBe(true);
    expect(repo.keys.size).toBe(0);
    const outro = await runWorkflowUpsert(upsert({ nome: 'B', sku: 'AB-1' }), context(), keyedDeps(repo));
    expect(outro.ok).toBe(true);
  });

  it('solta a reserva que o REGISTRO cita, mesmo que a declaração já não a produza', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('produtos', 'p1', { nome: 'A', sku: 'AB-1', keyRefs: { sku: 'produtos|sku|FORMATO-ANTIGO' } });
    repo.seedKey('produtos|sku|FORMATO-ANTIGO', 'p1', 'sku', ['FORMATO-ANTIGO']);
    await runWorkflowRemove({ table: 'produtos', id: 'p1' } as RemoveSpec, context(), keyedDeps(repo));
    expect(repo.keys.size).toBe(0);
  });

  it('a coleção SEM chave nenhuma segue gravando exatamente como antes', async () => {
    const repo = new FakeMutationRepository();
    const result = await runWorkflowUpsert(
      { table: 'processos', data: { title: 'X' } } as UpsertSpec,
      context(),
      deps(repo),
    );
    expect(result.ok).toBe(true);
    expect(repo.keys.size).toBe(0);
    expect(repo.store.get('processos/gen-1')).not.toHaveProperty('keyRefs');
  });
});

describe('janela de edição na gravação por automação, agente e portal', () => {
  const mensagensScreen: SchemaScreen = {
    id: 'mensagens',
    titleSingular: 'Mensagem',
    titleFieldKey: 'texto',
    fields: [
      { key: 'texto', label: 'Texto', type: 'text', required: true, order: 0, origin: 'plugin' },
      { key: 'lida', label: 'Lida', type: 'checkbox', required: false, order: 1, origin: 'plugin' },
    ],
    editWindow: { minutes: 15, delete: true },
    memberWritableFields: ['lida'],
  };
  const notasScreen: SchemaScreen = {
    id: 'notas',
    titleSingular: 'Nota',
    titleFieldKey: 'texto',
    fields: [{ key: 'texto', label: 'Texto', type: 'text', required: true, order: 0, origin: 'plugin' }],
    editWindow: { minutes: 15 },
  };
  const windowDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([mensagensScreen, notasScreen]),
  });
  const hourAgo = (): Date => new Date(Date.now() - 60 * 60_000);
  const minuteAgo = (): Date => new Date(Date.now() - 60_000);

  it('recusa alterar o conteúdo depois do prazo, sem gravar nada', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('mensagens', 'm1', { texto: 'oi', createdAt: hourAgo() });
    const outcome = await runWorkflowUpsert(
      { table: 'mensagens', id: 'm1', data: { texto: 'olá' } } as UpsertSpec, context(), windowDeps(repo));
    expect(outcome).toEqual({
      ok: false,
      error: '@core.automation/mutation.upsert.edit-window-closed',
      errorParams: { minutes: '15' },
    });
    expect(repo.updateCalls).toHaveLength(0);
  });

  it('altera dentro do prazo — o carimbo do fluxo logo depois da criação cabe na janela', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('mensagens', 'm1', { texto: 'oi', createdAt: minuteAgo() });
    const outcome = await runWorkflowUpsert(
      { table: 'mensagens', id: 'm1', data: { texto: 'olá' } } as UpsertSpec, context(), windowDeps(repo));
    expect(outcome.ok).toBe(true);
  });

  it('depois do prazo, só passa o que qualquer membro grava — e o valor reenviado igual não é alteração', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('mensagens', 'm1', { texto: 'oi', lida: false, createdAt: hourAgo() });
    const lida = await runWorkflowUpsert(
      { table: 'mensagens', id: 'm1', data: { lida: true } } as UpsertSpec, context(), windowDeps(repo));
    expect(lida.ok).toBe(true);
    const mesmoTexto = await runWorkflowUpsert(
      { table: 'mensagens', id: 'm1', data: { texto: 'oi', lida: true } } as UpsertSpec, context(), windowDeps(repo));
    expect(mesmoTexto.ok).toBe(true);
  });

  it('registro sem `createdAt` está fechado, como na regra', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('mensagens', 'm1', { texto: 'oi' });
    const outcome = await runWorkflowUpsert(
      { table: 'mensagens', id: 'm1', data: { texto: 'olá' } } as UpsertSpec, context(), windowDeps(repo));
    expect(outcome.ok).toBe(false);
  });

  it('criar nunca é barrado', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert({ table: 'mensagens', data: { texto: 'oi' } } as UpsertSpec, context(), windowDeps(repo));
    expect(outcome.ok).toBe(true);
  });

  it('com `delete: true`, recusa excluir depois do prazo ANTES da cascata', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('mensagens', 'm1', { texto: 'oi', createdAt: hourAgo() });
    const outcome = await runWorkflowRemove({ table: 'mensagens', id: 'm1' } as RemoveSpec, context(), windowDeps(repo));
    expect(outcome).toEqual({
      ok: false,
      error: '@core.automation/mutation.remove.edit-window-closed',
      errorParams: { minutes: '15' },
    });
    expect(repo.deleteCalls).toHaveLength(0);
  });

  it('sem `delete`, excluir segue livre depois do prazo', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('notas', 'n1', { texto: 'oi', createdAt: hourAgo() });
    const outcome = await runWorkflowRemove({ table: 'notas', id: 'n1' } as RemoveSpec, context(), windowDeps(repo));
    expect(outcome.ok).toBe(true);
    expect(repo.deleteCalls).toHaveLength(1);
  });
});

describe('trava por estado na gravação por automação, agente, importação e portal (#124)', () => {
  const faturasScreen: SchemaScreen = {
    id: 'faturas',
    titleSingular: 'Fatura',
    titleFieldKey: 'numero',
    fields: [
      { key: 'numero', label: 'Número', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'status', label: 'Status', type: 'text', required: false, order: 1, origin: 'plugin' },
      { key: 'valor', label: 'Valor', type: 'number', required: false, order: 2, origin: 'plugin' },
      { key: 'nota', label: 'Nota', type: 'text', required: false, order: 3, origin: 'plugin' },
    ],
    lock: {
      field: 'status',
      in: ['posted'],
      fields: ['nota'],
      delete: true,
      unlockedBy: ['com.acme.billing/wf-reopen', 'wf-escritorio'],
      message: '@com.acme.billing/lock.posted',
    },
  };
  const pedidosScreen: SchemaScreen = {
    id: 'pedidos',
    titleSingular: 'Pedido',
    titleFieldKey: 'numero',
    fields: [
      { key: 'numero', label: 'Número', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'status', label: 'Status', type: 'text', required: false, order: 1, origin: 'plugin' },
    ],
    lock: { field: 'status', in: ['confirmed'] },
  };
  const lockDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([faturasScreen, pedidosScreen]),
  });
  const running = (workflowDefinitionId: string, source?: { pluginId: string; templateId: string }): WorkflowContext => ({
    ...context(),
    execution: { id: 'x1', workflowDefinitionId, tenantId: 't1', ...(source ? { source } : {}) },
  });
  const agentContext = (): WorkflowContext => ({ ...context(), execution: { id: 'x1', workflowDefinitionId: '', tenantId: 't1' } });
  const write = (repo: FakeMutationRepository, data: Record<string, unknown>, ctx: WorkflowContext = context()) =>
    runWorkflowUpsert({ table: 'faturas', id: 'f1', data } as UpsertSpec, ctx, lockDeps(repo));

  it('recusa alterar o registro travado com a frase da tela, sem gravar nada — automação ou agente', async () => {
    for (const ctx of [context(), agentContext()]) {
      const repo = new FakeMutationRepository();
      repo.seed('faturas', 'f1', { numero: '123', status: 'posted', valor: 10 });
      expect(await write(repo, { valor: 20 }, ctx)).toEqual({ ok: false, error: '@com.acme.billing/lock.posted' });
      expect(repo.updateCalls).toHaveLength(0);
    }
  });

  it('sem frase declarada, recusa com a do kernel', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('pedidos', 'p1', { numero: '1', status: 'confirmed' });
    const outcome = await runWorkflowUpsert(
      { table: 'pedidos', id: 'p1', data: { numero: '2' } } as UpsertSpec, context(), lockDeps(repo));
    expect(outcome).toEqual({ ok: false, error: '@core.automation/mutation.upsert.record-locked' });
  });

  it('no registro travado passam os campos liberados e o valor reenviado igual', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('faturas', 'f1', { numero: '123', status: 'posted', valor: 10, nota: '' });
    expect((await write(repo, { nota: 'pago' })).ok).toBe(true);
    expect((await write(repo, { valor: 10, nota: 'pago de novo' })).ok).toBe(true);
  });

  it('fora do estado, altera — inclusive levando o registro PARA ele', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('faturas', 'f1', { numero: '123', status: 'draft', valor: 10 });
    expect((await write(repo, { valor: 20 })).ok).toBe(true);
    expect((await write(repo, { status: 'posted' })).ok).toBe(true);
    expect((await write(repo, { valor: 30 })).ok).toBe(false);
  });

  it('a automação do pacote em `unlockedBy` grava por cima — inclusive o campo que libera a trava', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('faturas', 'f1', { numero: '123', status: 'posted', valor: 10 });
    const reopen = running('instalada-42', { pluginId: 'com.acme.billing', templateId: 'wf-reopen' });
    expect((await write(repo, { status: 'draft', valor: 15 }, reopen)).ok).toBe(true);
    expect(repo.updateCalls).toHaveLength(1);
  });

  it('o mesmo templateId de OUTRA extensão não passa; a automação do escritório passa pelo id', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('faturas', 'f1', { numero: '123', status: 'posted', valor: 10 });
    const impostor = running('outra-7', { pluginId: 'com.other', templateId: 'wf-reopen' });
    expect((await write(repo, { valor: 15 }, impostor)).ok).toBe(false);
    expect((await write(repo, { valor: 15 }, running('wf-escritorio'))).ok).toBe(true);
  });

  it('a alteração que leu o rascunho é recusada se o registro foi lançado antes de ela gravar', async () => {
    class StaleRead extends FakeMutationRepository {
      override async getById(tenantId: string, collection: string, id: string) {
        const current = await super.getById(tenantId, collection, id);
        return current ? { ...current, status: 'draft' } : current;
      }
    }
    const repo = new StaleRead();
    repo.seed('faturas', 'f1', { numero: '123', status: 'posted', valor: 10 });
    expect(await write(repo, { valor: 20 })).toEqual({ ok: false, error: '@com.acme.billing/lock.posted' });
    expect(repo.updateCalls).toHaveLength(0);
  });

  it('com `delete: true`, recusa excluir o registro travado ANTES da cascata; a automação da saída exclui', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('faturas', 'f1', { numero: '123', status: 'posted' });
    const refused = await runWorkflowRemove({ table: 'faturas', id: 'f1' } as RemoveSpec, context(), lockDeps(repo));
    expect(refused).toEqual({ ok: false, error: '@com.acme.billing/lock.posted' });
    expect(repo.deleteCalls).toHaveLength(0);
    const reopen = running('instalada-42', { pluginId: 'com.acme.billing', templateId: 'wf-reopen' });
    expect((await runWorkflowRemove({ table: 'faturas', id: 'f1' } as RemoveSpec, reopen, lockDeps(repo))).ok).toBe(true);
  });

  it('sem `delete`, excluir o registro travado segue a permissão', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('pedidos', 'p1', { numero: '1', status: 'confirmed' });
    expect((await runWorkflowRemove({ table: 'pedidos', id: 'p1' } as RemoveSpec, context(), lockDeps(repo))).ok).toBe(true);
  });

  describe('entrada no estado travado (`enteredBy`)', () => {
    const notasScreen: SchemaScreen = {
      id: 'notas',
      titleSingular: 'Nota',
      titleFieldKey: 'numero',
      fields: [
        { key: 'numero', label: 'Número', type: 'text', required: false, order: 0, origin: 'plugin' },
        { key: 'status', label: 'Status', type: 'text', required: false, order: 1, origin: 'plugin' },
      ],
      lock: { field: 'status', in: ['posted'], enteredBy: ['com.acme.billing/wf-post'] },
    };
    const entryDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
      mutationRepository: repo,
      screenProvider: fakeScreenProvider([notasScreen]),
    });
    const post = running('instalada-9', { pluginId: 'com.acme.billing', templateId: 'wf-post' });
    const ENTRY = '@core.automation/mutation.upsert.record-lock-entry';

    it('o agente, a importação e outra automação não criam a nota já lançada, nem a levam até lá', async () => {
      for (const ctx of [agentContext(), running('outra-1')]) {
        const repo = new FakeMutationRepository();
        expect(await runWorkflowUpsert({ table: 'notas', data: { numero: '1', status: 'posted' } } as UpsertSpec, ctx, entryDeps(repo)))
          .toEqual({ ok: false, error: ENTRY });
        repo.seed('notas', 'n1', { numero: '1', status: 'draft' });
        expect(await runWorkflowUpsert({ table: 'notas', id: 'n1', data: { status: 'posted' } } as UpsertSpec, ctx, entryDeps(repo)))
          .toEqual({ ok: false, error: ENTRY });
        expect(repo.createCalls).toHaveLength(0);
        expect(repo.updateCalls).toHaveLength(0);
      }
    });

    it('a automação nomeada lança; fora do estado travado, qualquer um grava', async () => {
      const repo = new FakeMutationRepository();
      repo.seed('notas', 'n1', { numero: '1', status: 'draft' });
      expect((await runWorkflowUpsert({ table: 'notas', id: 'n1', data: { status: 'posted' } } as UpsertSpec, post, entryDeps(repo))).ok).toBe(true);
      expect((await runWorkflowUpsert({ table: 'notas', data: { numero: '2', status: 'posted' } } as UpsertSpec, post, entryDeps(repo))).ok).toBe(true);
      expect((await runWorkflowUpsert({ table: 'notas', data: { numero: '3', status: 'draft' } } as UpsertSpec, agentContext(), entryDeps(repo))).ok).toBe(true);
    });

    it('a semente da extensão traz a nota já lançada', async () => {
      const repo = new FakeMutationRepository();
      const outcome = await runWorkflowUpsert(
        { table: 'notas', data: { numero: '1', status: 'posted' } } as UpsertSpec, context(), entryDeps(repo), { seed: true });
      expect(outcome.ok).toBe(true);
    });
  });
});

describe('trava que vem do pai (`fromParent`) na gravação por automação, agente, importação e portal (#124)', () => {
  const faturasScreen: SchemaScreen = {
    id: 'faturas',
    titleSingular: 'Fatura',
    titleFieldKey: 'numero',
    fields: [
      { key: 'numero', label: 'Número', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'status', label: 'Status', type: 'text', required: false, order: 1, origin: 'plugin' },
    ],
    lock: { field: 'status', in: ['posted'], unlockedBy: ['com.acme.billing/wf-reopen'] },
  };
  const linhasScreen: SchemaScreen = {
    id: 'linhas',
    titleSingular: 'Linha',
    titleFieldKey: 'descricao',
    parentFieldKey: 'faturaId',
    recordLockParent: { collection: 'faturas', field: 'faturaId' },
    fields: [
      { key: 'faturaId', label: 'Fatura', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'descricao', label: 'Descrição', type: 'text', required: false, order: 1, origin: 'plugin' },
      { key: 'valor', label: 'Valor', type: 'number', required: false, order: 2, origin: 'plugin' },
      { key: 'obs', label: 'Obs', type: 'text', required: false, order: 3, origin: 'plugin' },
    ],
    lock: { fromParent: true, fields: ['obs'] },
  };
  const parentDeps = (repo: FakeMutationRepository, line: SchemaScreen = linhasScreen): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([faturasScreen, line]),
  });
  const seeded = (): FakeMutationRepository => {
    const repo = new FakeMutationRepository();
    repo.seed('faturas', 'aberta', { numero: '1', status: 'draft' });
    repo.seed('faturas', 'lancada', { numero: '2', status: 'posted' });
    return repo;
  };
  const agentContext = (): WorkflowContext => ({ ...context(), execution: { id: 'x1', workflowDefinitionId: '', tenantId: 't1' } });
  const reopen: WorkflowContext = {
    ...context(),
    execution: { id: 'x1', workflowDefinitionId: 'instalada-42', tenantId: 't1', source: { pluginId: 'com.acme.billing', templateId: 'wf-reopen' } },
  };
  const UPSERT = '@core.automation/mutation.upsert.parent-locked';
  const REMOVE = '@core.automation/mutation.remove.parent-locked';
  const line = (repo: FakeMutationRepository, data: Record<string, unknown>, id?: string, ctx: WorkflowContext = agentContext()) =>
    runWorkflowUpsert({ table: 'linhas', ...(id ? { id } : {}), data } as UpsertSpec, ctx, parentDeps(repo));

  it('não cria linha na fatura lançada; na aberta, cria', async () => {
    const repo = seeded();
    expect(await line(repo, { faturaId: 'lancada', descricao: 'x', valor: 1 })).toEqual({ ok: false, error: UPSERT });
    expect(repo.createCalls).toHaveLength(0);
    expect((await line(repo, { faturaId: 'aberta', descricao: 'x', valor: 1 })).ok).toBe(true);
  });

  it('não altera a linha da fatura lançada, salvo o campo liberado; a da aberta, altera', async () => {
    const repo = seeded();
    repo.seed('linhas', 'l1', { faturaId: 'lancada', descricao: 'x', valor: 1 });
    repo.seed('linhas', 'l2', { faturaId: 'aberta', descricao: 'y', valor: 1 });
    expect(await line(repo, { valor: 2 }, 'l1')).toEqual({ ok: false, error: UPSERT });
    expect((await line(repo, { obs: 'conferida' }, 'l1')).ok).toBe(true);
    expect((await line(repo, { valor: 2 }, 'l2')).ok).toBe(true);
  });

  it('mudar a linha de fatura pergunta pelas duas', async () => {
    const repo = seeded();
    repo.seed('linhas', 'l1', { faturaId: 'aberta', descricao: 'x' });
    repo.seed('linhas', 'l2', { faturaId: 'lancada', descricao: 'y' });
    expect(await line(repo, { faturaId: 'lancada' }, 'l1')).toEqual({ ok: false, error: UPSERT });
    expect(await line(repo, { faturaId: 'aberta' }, 'l2')).toEqual({ ok: false, error: UPSERT });
  });

  it('não exclui a linha da fatura lançada; a saída da fatura (`unlockedBy` dela) mexe nas linhas', async () => {
    const repo = seeded();
    repo.seed('linhas', 'l1', { faturaId: 'lancada', descricao: 'x', valor: 1 });
    expect(await runWorkflowRemove({ table: 'linhas', id: 'l1' } as RemoveSpec, agentContext(), parentDeps(repo)))
      .toEqual({ ok: false, error: REMOVE });
    expect(repo.deleteCalls).toHaveLength(0);
    expect((await line(repo, { valor: 5 }, 'l1', reopen)).ok).toBe(true);
    expect((await runWorkflowRemove({ table: 'linhas', id: 'l1' } as RemoveSpec, reopen, parentDeps(repo))).ok).toBe(true);
  });

  it('a frase declarada pelo filho vence a do kernel', async () => {
    const repo = seeded();
    const declared = { ...linhasScreen, lock: { fromParent: true, message: '@com.acme.billing/lines.posted' } } as SchemaScreen;
    expect(await runWorkflowUpsert({ table: 'linhas', data: { faturaId: 'lancada' } } as UpsertSpec, agentContext(), parentDeps(repo, declared)))
      .toEqual({ ok: false, error: '@com.acme.billing/lines.posted' });
  });

  it('a linha órfã não trava; a semente da extensão passa; `fields` malformado trava tudo', async () => {
    const repo = seeded();
    expect((await line(repo, { faturaId: 'sumiu', descricao: 'x' })).ok).toBe(true);
    expect((await line(repo, { descricao: 'sem pai' })).ok).toBe(true);
    expect((await runWorkflowUpsert(
      { table: 'linhas', data: { faturaId: 'lancada', descricao: 'x' } } as UpsertSpec, context(), parentDeps(repo), { seed: true })).ok).toBe(true);
    const broken = { ...linhasScreen, lock: { fromParent: true, fields: 'obs' } } as unknown as SchemaScreen;
    expect(await runWorkflowUpsert({ table: 'linhas', data: { faturaId: 'aberta' } } as UpsertSpec, agentContext(), parentDeps(repo, broken)))
      .toEqual({ ok: false, error: UPSERT });
  });

  it('um nível só: o pai que também segue o próprio pai não trava ninguém', async () => {
    const repo = seeded();
    const chained: SchemaScreen = { ...faturasScreen, lock: { fromParent: true } } as SchemaScreen;
    const deps2: WorkflowMutationDeps = { mutationRepository: repo, screenProvider: fakeScreenProvider([chained, linhasScreen]) };
    expect((await runWorkflowUpsert({ table: 'linhas', data: { faturaId: 'lancada' } } as UpsertSpec, agentContext(), deps2)).ok).toBe(true);
  });
});

describe('visibilidade por registro na gravação', () => {
  /**
   * O agente grava POR uma pessoa, e com o `reader` dela no contexto: o registro que a regra lhe
   * esconde não é alterado nem excluído — e a resposta é a de quem não existe. A automação não tem
   * leitor, e grava como sempre: numerar, encaminhar e contar precisam da coleção inteira.
   */
  const respostasScreen: SchemaScreen = {
    id: 'respostas',
    titleSingular: 'Resposta',
    titleFieldKey: 'texto',
    fields: [
      { key: 'texto', label: 'Texto', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'emissor', label: 'Emissor', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'plugin' },
    ],
    memberVisibility: { userFields: ['emissor'] },
  };
  const visibilityDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([respostasScreen]),
  });
  const asAna = (): WorkflowContext => ({ ...context(), reader: { uid: 'ana', permissions: ['respostas.update'] } });

  it('não altera o registro que não a nomeia, e responde como se ele não existisse', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('respostas', 'r1', { texto: 'da bia', emissor: 'bia' });
    const outcome = await runWorkflowUpsert(
      { table: 'respostas', id: 'r1', data: { texto: 'mexi' } } as UpsertSpec, asAna(), visibilityDeps(repo));
    expect(outcome).toEqual({ ok: false, error: '@core.records/record.not-found' });
    expect(repo.updateCalls).toHaveLength(0);
  });

  it('altera o que a nomeia, e cria nomeando outra pessoa', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('respostas', 'r1', { texto: 'da ana', emissor: 'ana' });
    expect((await runWorkflowUpsert(
      { table: 'respostas', id: 'r1', data: { texto: 'mexi' } } as UpsertSpec, asAna(), visibilityDeps(repo))).ok).toBe(true);
    expect((await runWorkflowUpsert(
      { table: 'respostas', data: { texto: 'para a bia', emissor: 'bia' } } as UpsertSpec, asAna(), visibilityDeps(repo))).ok).toBe(true);
  });

  it('não exclui o que não a nomeia — a resposta é a de um id que não está lá', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('respostas', 'r1', { texto: 'da bia', emissor: 'bia' });
    const outcome = await runWorkflowRemove({ table: 'respostas', id: 'r1' } as RemoveSpec, asAna(), visibilityDeps(repo));
    expect(outcome).toEqual({ ok: true, value: { id: 'r1', removed: false } });
    expect(repo.deleteCalls).toHaveLength(0);
  });

  it('a automação, sem leitor, grava e exclui como sempre', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('respostas', 'r1', { texto: 'da bia', emissor: 'bia' });
    expect((await runWorkflowUpsert(
      { table: 'respostas', id: 'r1', data: { texto: 'numerada' } } as UpsertSpec, context(), visibilityDeps(repo))).ok).toBe(true);
    expect((await runWorkflowRemove({ table: 'respostas', id: 'r1' } as RemoveSpec, context(), visibilityDeps(repo))).ok).toBe(true);
    expect(repo.deleteCalls).toHaveLength(1);
  });
});

describe('visibilidade herdada na gravação (#66)', () => {
  /**
   * A raiz sai do PRÓPRIO registro — a referência ao cliente —, e não de quem grava: a automação sem
   * pessoa, o agente e o portal chegam ao mesmo carimbo. Quem grava por uma pessoa (o agente) não põe o
   * registro numa raiz que ela não vê, nem altera o que pertence a uma raiz alheia.
   */
  const clientes: SchemaScreen = {
    id: 'clientes',
    titleSingular: 'Cliente',
    titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'responsavel', label: 'Responsável', type: 'reference', refEntity: 'members', required: false, order: 1, origin: 'plugin' },
    ],
    memberVisibility: { userFields: ['responsavel'] },
  };
  const notas: SchemaScreen = {
    id: 'notas',
    titleSingular: 'Nota',
    titleFieldKey: 'numero',
    fields: [
      { key: 'numero', label: 'Número', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'cliente', label: 'Cliente', type: 'reference', refEntity: 'clientes', required: false, order: 1, origin: 'plugin' },
    ],
    memberVisibility: { userFields: [], inheritFrom: { field: 'cliente' }, rootField: 'cliente', rootCollection: 'clientes' },
  };
  const inheritDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([clientes, notas]),
  });
  const seeded = (): FakeMutationRepository => {
    const repo = new FakeMutationRepository();
    repo.seed('clientes', 'A', { nome: 'A', responsavel: 'ana' });
    repo.seed('clientes', 'B', { nome: 'B', responsavel: 'bia' });
    return repo;
  };
  const asAna = (): WorkflowContext => ({ ...context(), reader: { uid: 'ana', permissions: ['notas.create', 'notas.update'] } });

  it('a automação cria com o carimbo da referência', async () => {
    const repo = seeded();
    const outcome = await runWorkflowUpsert({ table: 'notas', data: { numero: '1', cliente: 'B' } } as UpsertSpec, context(), inheritDeps(repo));
    expect(outcome.ok).toBe(true);
    expect(repo.createCalls[0].data).toMatchObject({ cliente: 'B', visibilityRoot: 'B' });
  });

  it('criar sem a referência à raiz é recusado — o registro nunca cai numa raiz por acaso', async () => {
    const outcome = await runWorkflowUpsert({ table: 'notas', data: { numero: '1' } } as UpsertSpec, context(), inheritDeps(seeded()));
    expect(outcome).toEqual({ ok: false, error: '@core.automation/mutation.upsert.visibility-root-required', errorParams: { field: 'Cliente' } });
  });

  it('o agente não cria numa raiz que não vê, e não altera o que pertence a ela', async () => {
    const repo = seeded();
    expect(await runWorkflowUpsert({ table: 'notas', data: { numero: '1', cliente: 'B' } } as UpsertSpec, asAna(), inheritDeps(repo)))
      .toEqual({ ok: false, error: '@core.automation/mutation.upsert.visibility-root-unseen', errorParams: { field: 'Cliente' } });
    repo.seed('notas', 'n1', { numero: '1', cliente: 'B', visibilityRoot: 'B' });
    expect(await runWorkflowUpsert({ table: 'notas', id: 'n1', data: { numero: '2' } } as UpsertSpec, asAna(), inheritDeps(repo)))
      .toEqual({ ok: false, error: '@core.records/record.not-found' });
    expect(await runWorkflowRemove({ table: 'notas', id: 'n1' } as RemoveSpec, asAna(), inheritDeps(repo)))
      .toEqual({ ok: true, value: { id: 'n1', removed: false } });
  });

  it('o agente cria e altera na raiz que o nomeia', async () => {
    const repo = seeded();
    expect((await runWorkflowUpsert({ table: 'notas', data: { numero: '1', cliente: 'A' } } as UpsertSpec, asAna(), inheritDeps(repo))).ok).toBe(true);
    repo.seed('notas', 'n1', { numero: '1', cliente: 'A', visibilityRoot: 'A' });
    expect((await runWorkflowUpsert({ table: 'notas', id: 'n1', data: { numero: '2' } } as UpsertSpec, asAna(), inheritDeps(repo))).ok).toBe(true);
  });

  it('alterar o registro antigo, ainda sem carimbo, já o carimba; mover recarimba', async () => {
    const repo = seeded();
    repo.seed('notas', 'velha', { numero: '1', cliente: 'A' });
    await runWorkflowUpsert({ table: 'notas', id: 'velha', data: { numero: '2' } } as UpsertSpec, context(), inheritDeps(repo));
    expect(repo.updateCalls[0].data).toMatchObject({ visibilityRoot: 'A' });
    repo.seed('notas', 'n2', { numero: '1', cliente: 'A', visibilityRoot: 'A' });
    await runWorkflowUpsert({ table: 'notas', id: 'n2', data: { cliente: 'B' } } as UpsertSpec, context(), inheritDeps(repo));
    expect(repo.updateCalls[1].data).toMatchObject({ cliente: 'B', visibilityRoot: 'B' });
  });

  it('alterar sem tocar a raiz, num registro já carimbado, não regrava o carimbo', async () => {
    const repo = seeded();
    repo.seed('notas', 'n1', { numero: '1', cliente: 'A', visibilityRoot: 'A' });
    await runWorkflowUpsert({ table: 'notas', id: 'n1', data: { numero: '2' } } as UpsertSpec, context(), inheritDeps(repo));
    expect(repo.updateCalls[0].data).not.toHaveProperty('visibilityRoot');
  });
});

describe('visibilidade herdada pela cadeia e mesma raiz (#71)', () => {
  const ref = (key: string, label: string, refEntity: string) => ({ key, label, type: 'reference' as const, refEntity, required: false, order: 1, origin: 'plugin' as const });
  const empresas: SchemaScreen = { id: 'empresas', titleSingular: 'Empresa', titleFieldKey: 'nome', fields: [ref('responsavel', 'Responsável', 'members')], memberVisibility: { userFields: ['responsavel'] } };
  const lotes: SchemaScreen = {
    id: 'lotes', titleSingular: 'Lote', titleFieldKey: 'nome', fields: [ref('empresa', 'Empresa', 'empresas')],
    memberVisibility: { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' },
  };
  const centros: SchemaScreen = {
    id: 'centros', titleSingular: 'Centro', titleFieldKey: 'nome', fields: [ref('empresa', 'Empresa', 'empresas')],
    memberVisibility: { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' },
  };
  const lancamentos: SchemaScreen = {
    id: 'lancamentos', titleSingular: 'Lançamento', titleFieldKey: 'memo', parentFieldKey: 'lote',
    fields: [{ key: 'memo', label: 'Memo', type: 'text', required: false, order: 0, origin: 'plugin' }, ref('lote', 'Lote', 'lotes'), ref('centro', 'Centro de custo', 'centros')],
    memberVisibility: { userFields: [], inheritFrom: 'parent', rootField: 'lote', rootCollection: 'empresas', viaCollection: 'lotes' },
  };
  const chainDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({ mutationRepository: repo, screenProvider: fakeScreenProvider([empresas, lotes, centros, lancamentos]) });
  const seeded = () => {
    const repo = new FakeMutationRepository();
    repo.seed('empresas', 'E1', { responsavel: 'ana' });
    repo.seed('empresas', 'E2', { responsavel: 'bia' });
    repo.seed('lotes', 'L1', { empresa: 'E1', visibilityRoot: 'E1' });
    repo.seed('lotes', 'L0', { empresa: 'E1' });
    repo.seed('centros', 'C1', { empresa: 'E1', visibilityRoot: 'E1' });
    repo.seed('centros', 'C2', { empresa: 'E2', visibilityRoot: 'E2' });
    return repo;
  };

  it('criar pela cadeia copia o carimbo da fonte', async () => {
    const repo = seeded();
    expect((await runWorkflowUpsert({ table: 'lancamentos', data: { memo: 'x', lote: 'L1' } } as UpsertSpec, context(), chainDeps(repo))).ok).toBe(true);
    expect(repo.createCalls[0].data).toMatchObject({ lote: 'L1', visibilityRoot: 'E1' });
  });

  it('a fonte ainda sem carimbo não deixa criar — não há raiz para herdar', async () => {
    expect(await runWorkflowUpsert({ table: 'lancamentos', data: { memo: 'x', lote: 'L0' } } as UpsertSpec, context(), chainDeps(seeded())))
      .toEqual({ ok: false, error: '@core.automation/mutation.upsert.visibility-root-required', errorParams: { field: 'Lote' } });
  });

  it('o centro de custo de outra empresa é recusado, mesmo para a automação', async () => {
    const repo = seeded();
    expect(await runWorkflowUpsert({ table: 'lancamentos', data: { memo: 'x', lote: 'L1', centro: 'C2' } } as UpsertSpec, context(), chainDeps(repo)))
      .toEqual({ ok: false, error: '@core.automation/mutation.upsert.visibility-cross-root', errorParams: { field: 'Centro de custo' } });
    expect((await runWorkflowUpsert({ table: 'lancamentos', data: { memo: 'x', lote: 'L1', centro: 'C1' } } as UpsertSpec, context(), chainDeps(repo))).ok).toBe(true);
  });

  // #105: a árvore dentro de uma raiz (o centro-mãe) era ligada a outra raiz por toda gravação fora do formulário.
  describe('a autorreferência (#105)', () => {
    const arvore: SchemaScreen = { ...centros, fields: [...centros.fields, ref('mae', 'Centro-mãe', 'centros')] };
    const treeDeps = (repo: FakeMutationRepository): WorkflowMutationDeps =>
      ({ mutationRepository: repo, screenProvider: fakeScreenProvider([empresas, lotes, arvore, lancamentos]) });

    it('o centro-mãe de outra empresa é recusado; o da mesma empresa passa', async () => {
      const repo = seeded();
      expect(await runWorkflowUpsert({ table: 'centros', data: { empresa: 'E1', mae: 'C2' } } as UpsertSpec, context(), treeDeps(repo)))
        .toEqual({ ok: false, error: '@core.automation/mutation.upsert.visibility-cross-root', errorParams: { field: 'Centro-mãe' } });
      expect((await runWorkflowUpsert({ table: 'centros', data: { empresa: 'E1', mae: 'C1' } } as UpsertSpec, context(), treeDeps(repo))).ok).toBe(true);
    });

    it('o registro que aponta para si muda de empresa — o carimbo antigo dele não conta', async () => {
      const repo = seeded();
      expect((await runWorkflowUpsert({ table: 'centros', id: 'C1', data: { empresa: 'E2', mae: 'C1' } } as UpsertSpec, context(), treeDeps(repo))).ok).toBe(true);
    });
  });
});

describe('chave e número por raiz (#72)', () => {
  const empresas: SchemaScreen = { id: 'empresas', titleSingular: 'Empresa', titleFieldKey: 'nome', fields: [], memberVisibility: { userFields: ['responsavel'] } };
  const funcionarios: SchemaScreen = {
    id: 'funcionarios', titleSingular: 'Funcionário', titleFieldKey: 'nome',
    fields: [
      { key: 'nome', label: 'Nome', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'cpf', label: 'CPF', type: 'text', required: false, order: 1, origin: 'plugin' },
      { key: 'matricula', label: 'Matrícula', type: 'text', required: false, order: 2, origin: 'plugin', autoValue: { pattern: '0000', sequence: { scope: 'root' } } },
      { key: 'empresa', label: 'Empresa', type: 'reference', refEntity: 'empresas', required: false, order: 3, origin: 'plugin' },
    ],
    keys: [{ name: 'cpf', kind: 'unique', fields: ['cpf'], scope: 'root' }],
    memberVisibility: { userFields: [], inheritFrom: { field: 'empresa' }, rootField: 'empresa', rootCollection: 'empresas' },
  };
  const rootDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({ mutationRepository: repo, screenProvider: fakeScreenProvider([empresas, funcionarios]) });
  const hire = (repo: FakeMutationRepository, cpf: string, empresa: string) =>
    runWorkflowUpsert({ table: 'funcionarios', data: { nome: cpf, cpf, empresa } } as UpsertSpec, context(), rootDeps(repo));

  it('o mesmo CPF em duas empresas passa; na mesma empresa, é recusado', async () => {
    const repo = new FakeMutationRepository();
    expect((await hire(repo, '123', 'E1')).ok).toBe(true);
    expect((await hire(repo, '123', 'E2')).ok).toBe(true);
    expect(await hire(repo, '123', 'E1')).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.key-conflict' });
  });

  it('a matrícula conta por empresa — um contador por raiz', async () => {
    const repo = new FakeMutationRepository();
    const numbers = [];
    for (const [cpf, empresa] of [['1', 'E1'], ['2', 'E1'], ['3', 'E2']]) {
      const outcome = await hire(repo, cpf, empresa);
      numbers.push(outcome.ok ? `${empresa}:${String(outcome.value.record.matricula)}` : outcome.error);
    }
    expect(numbers).toEqual(['E1:0001', 'E1:0002', 'E2:0001']);
    expect(repo.createCalls[0].sequences).toMatchObject([{ field: 'matricula', counterId: 'funcionarios|matricula|E1|' }]);
  });
});

describe('número sequencial na gravação por automação, agente e portal', () => {
  const comunicacoes: SchemaScreen = {
    id: 'comunicacoes',
    titleSingular: 'Comunicação',
    titleFieldKey: 'assunto',
    fields: [
      { key: 'assunto', label: 'Assunto', type: 'text', required: true, order: 0, origin: 'plugin' },
      {
        key: 'protocolo', label: 'Protocolo', type: 'text', required: true, order: 1, origin: 'plugin',
        autoValue: { pattern: 'YYYY/000000', sequence: { resetBy: 'year' } },
      },
    ],
  };
  const andamentos: SchemaScreen = {
    id: 'andamentos',
    titleSingular: 'Andamento',
    titleFieldKey: 'texto',
    parentFieldKey: 'processoId',
    fields: [
      { key: 'texto', label: 'Texto', type: 'text', required: false, order: 0, origin: 'plugin' },
      { key: 'processoId', label: 'Processo', type: 'text', required: false, order: 1, origin: 'plugin' },
      {
        key: 'ordem', label: 'Ordem', type: 'number', required: false, order: 2, origin: 'plugin',
        autoValue: { pattern: '', sequence: { scope: 'parent' } },
      },
    ],
  };
  const numberedDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([comunicacoes, andamentos]),
  });
  const at = (iso: string, timeZone?: string): WorkflowContext => ({
    ...context(),
    services: { logger, now: () => new Date(iso), ...(timeZone ? { timeZone } : {}) },
  });

  it('a criação leva ao repositório o contador do ano no fuso do escritório, e o registro volta numerado', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert(
      { table: 'comunicacoes', data: { assunto: 'Intimação' } },
      at('2027-01-01T02:00:00Z', 'America/Sao_Paulo'),
      numberedDeps(repo),
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(repo.createCalls[0].sequences).toMatchObject([{ field: 'protocolo', counterId: 'comunicacoes|protocolo||2026' }]);
    expect(repo.createCalls[0].data).not.toHaveProperty('protocolo');
    expect(outcome.value.record.protocolo).toBe('2026/000001');
  });

  it('quem grava não escreve o número: a automação estrita é recusada com o motivo, e nada é gravado', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert(
      { table: 'comunicacoes', data: { assunto: 'x', protocolo: '2026/000777' } },
      at('2026-05-01T12:00:00Z'),
      numberedDeps(repo),
    );
    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.error).toBe('@core.automation/mutation.upsert.invalid');
    expect(JSON.stringify(outcome.errorParams)).toContain('mutation.path.sequence-assigned');
    expect(repo.createCalls).toHaveLength(0);
  });

  it('o passo "Gravar Registro", que descarta o que não se grava, numera mesmo assim', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert(
      { table: 'comunicacoes', data: { assunto: 'x', protocolo: '2026/000777' } },
      at('2026-05-01T12:00:00Z'),
      numberedDeps(repo),
      { ignoreUnwritableFields: true },
    );
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.value.record.protocolo).toBe('2026/000001');
  });

  it('a alteração não renumera: o número dado na criação fica', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('comunicacoes', 'c1', { assunto: 'a', protocolo: '2026/000001' });
    const outcome = await runWorkflowUpsert(
      { table: 'comunicacoes', id: 'c1', data: { assunto: 'b' } },
      at('2026-05-01T12:00:00Z'),
      numberedDeps(repo),
    );
    expect(outcome.ok).toBe(true);
    expect(repo.updateCalls[0].data).not.toHaveProperty('protocolo');
    expect(repo.store.get('comunicacoes/c1')).toMatchObject({ assunto: 'b', protocolo: '2026/000001' });
    expect(repo.counters.size).toBe(0);
  });

  it('o escopo do pai conta por pai; sem pai, recusa nomeando o campo e o pai', async () => {
    const repo = new FakeMutationRepository();
    const ctx = at('2026-05-01T12:00:00Z');
    const first = await runWorkflowUpsert({ table: 'andamentos', data: { texto: 'a', processoId: 'p1' } }, ctx, numberedDeps(repo));
    const second = await runWorkflowUpsert({ table: 'andamentos', data: { texto: 'b', processoId: 'p1' } }, ctx, numberedDeps(repo));
    const other = await runWorkflowUpsert({ table: 'andamentos', data: { texto: 'c', processoId: 'p2' } }, ctx, numberedDeps(repo));
    expect([first, second, other].map((outcome) => (outcome.ok ? outcome.value.record.ordem : null))).toEqual([1, 2, 1]);

    const orphan = await runWorkflowUpsert({ table: 'andamentos', data: { texto: 'd' } }, ctx, numberedDeps(repo));
    expect(orphan).toEqual({
      ok: false,
      error: '@core.automation/mutation.upsert.sequence-parent-required',
      errorParams: { field: 'ordem', parent: 'processoId' },
    });
  });

  it('a coleção sem campo numerado não leva contador nenhum ao repositório', async () => {
    const repo = new FakeMutationRepository();
    await upsert(repo, { table: 'processos', data: { title: 'Caso X' } });
    expect(repo.createCalls[0].sequences).toEqual([]);
  });
});

describe('opções da importação — chave primary como endereço, simulação e permissão da coleção', () => {
  const catalogScreen: SchemaScreen = {
    id: 'itens',
    titleSingular: 'Item',
    titleFieldKey: 'nome',
    fields: [
      { key: 'codigo', label: 'Código', type: 'text', required: true, order: 0, origin: 'design', rules: { format: { preset: 'upper' } } },
      { key: 'nome', label: 'Nome', type: 'text', required: true, order: 1, origin: 'design' },
      { key: 'email', label: 'E-mail', type: 'text', required: false, order: 2, origin: 'design' },
    ],
    keys: [
      { name: 'codigo', kind: 'primary', fields: ['codigo'] },
      { name: 'email', kind: 'unique', fields: ['email'] },
    ],
  };
  const importDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([catalogScreen, processosScreen]),
  });
  const importer = (permissions: string[] = ['*']): WorkflowContext => ({
    ...context(),
    actor: { userId: 'u-ana', name: 'Ana', photoURL: '', via: 'import', permissions },
    reader: { uid: 'u-ana', permissions },
  });
  const importOptions = { matchPrimaryKey: true, requireCollectionPermission: true, enforceRequired: true };

  it('sem id, a linha com a chave primary de um registro existente o ALTERA — e repetir não duplica', async () => {
    const repo = new FakeMutationRepository();
    const first = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo), importOptions);
    const again = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa grande' } }, importer(), importDeps(repo), importOptions);
    expect(first).toMatchObject({ ok: true, value: { created: true } });
    expect(again).toMatchObject({ ok: true, value: { created: false, id: first.ok ? first.value.id : '' } });
    expect(repo.createCalls).toHaveLength(1);
    expect(repo.store.get(`itens/${first.ok ? first.value.id : ''}`)).toMatchObject({ nome: 'Mesa grande', updatedVia: 'import' });
  });

  it('casa pela chave DEPOIS das regras do campo: "a-1" acha o registro gravado como "A-1"', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo), importOptions);
    const lower = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'a-1', nome: 'Mesa' } }, importer(), importDeps(repo), importOptions);
    expect(lower).toMatchObject({ ok: true, value: { created: false } });
  });

  it('a alteração pela chave é parcial: o que a linha não traz continua como estava', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa', email: 'a@x.com' } }, importer(), importDeps(repo), importOptions);
    const partial = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa nova' } }, importer(), importDeps(repo), importOptions);
    expect(partial.ok).toBe(true);
    expect(repo.store.get('itens/gen-1')).toMatchObject({ nome: 'Mesa nova', email: 'a@x.com' });
  });

  it('sem matchPrimaryKey, a mesma linha continua sendo recusada como duplicata — quem não pede não muda', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo));
    const again = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo));
    expect(again).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.key-conflict' });
  });

  it('a reserva sem registro vivo atrás não endereça nada: a linha tenta criar e a reserva a recusa', async () => {
    const repo = new FakeMutationRepository();
    repo.seedKey('itens|codigo|A-1', 'sumiu', 'codigo', ['A-1']);
    const outcome = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo), importOptions);
    expect(outcome).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.key-conflict' });
    expect(repo.store.has('itens/sumiu')).toBe(false);
  });

  it('cobra create para a linha que cria e update para a que altera', async () => {
    const repo = new FakeMutationRepository();
    const denied = await runWorkflowUpsert(
      { table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(['itens.update']), importDeps(repo), importOptions,
    );
    expect(denied).toMatchObject({ ok: false, error: '@core.access/permission.denied', errorParams: { permission: 'itens.create' } });

    await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo), importOptions);
    const noUpdate = await runWorkflowUpsert(
      { table: 'itens', data: { codigo: 'A-1', nome: 'Outra' } }, importer(['itens.create']), importDeps(repo), importOptions,
    );
    expect(noUpdate).toMatchObject({ ok: false, errorParams: { permission: 'itens.update' } });
    expect(repo.store.get('itens/gen-1')).toMatchObject({ nome: 'Mesa' });
  });

  it('com enforceRequired, o obrigatório vale sobre o registro INTEIRO: a alteração parcial não o cobra de novo', async () => {
    const repo = new FakeMutationRepository();
    await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo), importOptions);
    const partial = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', email: 'b@x.com' } }, importer(), importDeps(repo), importOptions);
    const cleared = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: '' } }, importer(), importDeps(repo), importOptions);
    expect(partial.ok).toBe(true);
    expect(cleared).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.required', errorParams: { field: 'Nome' } });
  });

  it('sem enforceRequired, o upsert de sempre continua sem cobrar o obrigatório — quem não pede não muda', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1' } }, importer(), importDeps(repo));
    expect(outcome.ok).toBe(true);
  });

  it('cobrar permissão sem ator recusa: a porta que pede isso responde por uma pessoa', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert({ table: 'processos', data: { title: 'X' } }, context(), importDeps(repo), importOptions);
    expect(outcome).toMatchObject({ ok: false, error: '@core.access/permission.denied' });
    expect(repo.createCalls).toHaveLength(0);
  });

  describe('dryRun', () => {
    it('confere e não grava nada — nem registro, nem reserva', async () => {
      const repo = new FakeMutationRepository();
      const outcome = await runWorkflowUpsert(
        { table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo), { ...importOptions, dryRun: true },
      );
      expect(outcome).toMatchObject({ ok: true, value: { created: true, id: '' } });
      expect(repo.createCalls).toHaveLength(0);
      expect(repo.keys.size).toBe(0);
    });

    it('diz que a linha ALTERARIA o registro que a chave primary endereça', async () => {
      const repo = new FakeMutationRepository();
      await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa' } }, importer(), importDeps(repo), importOptions);
      const outcome = await runWorkflowUpsert(
        { table: 'itens', data: { codigo: 'A-1', nome: 'Nova' } }, importer(), importDeps(repo), { ...importOptions, dryRun: true },
      );
      expect(outcome).toMatchObject({ ok: true, value: { created: false, id: 'gen-1' } });
      expect(repo.updateCalls).toHaveLength(0);
      expect(repo.store.get('itens/gen-1')).toMatchObject({ nome: 'Mesa' });
    });

    it('acusa a chave unique já de outro registro, como a gravação acusaria', async () => {
      const repo = new FakeMutationRepository();
      await runWorkflowUpsert({ table: 'itens', data: { codigo: 'A-1', nome: 'Mesa', email: 'a@x.com' } }, importer(), importDeps(repo), importOptions);
      const outcome = await runWorkflowUpsert(
        { table: 'itens', data: { codigo: 'B-2', nome: 'Cadeira', email: 'a@x.com' } }, importer(), importDeps(repo), { ...importOptions, dryRun: true },
      );
      expect(outcome).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.key-conflict', errorParams: { key: 'email' } });
    });

    it('acusa campo obrigatório ausente e campo desconhecido, como a gravação', async () => {
      const repo = new FakeMutationRepository();
      const missing = await runWorkflowUpsert(
        { table: 'itens', data: { codigo: 'A-1' } }, importer(), importDeps(repo), { ...importOptions, dryRun: true },
      );
      const unknown = await runWorkflowUpsert(
        { table: 'itens', data: { codigo: 'A-1', nome: 'X', inventado: 1 } }, importer(), importDeps(repo), { ...importOptions, dryRun: true },
      );
      expect(missing).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.required', errorParams: { field: 'Nome' } });
      expect(unknown).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.invalid' });
    });
  });
});

describe('valor de partida na criação — seedDefaults (portal)', () => {
  const pedidos: SchemaScreen = {
    id: 'pedidos',
    titleSingular: 'Pedido',
    titleFieldKey: 'assunto',
    fields: [
      { key: 'assunto', label: 'Assunto', type: 'text', required: true, order: 0, origin: 'design' },
      {
        key: 'situacao', label: 'Situação', type: 'select', required: true, order: 1, origin: 'design', defaultValue: 'pendente',
        options: [{ key: 'pendente', label: 'Pendente' }, { key: 'atendido', label: 'Atendido' }],
      },
      { key: 'canal', label: 'Canal', type: 'text', required: false, order: 2, origin: 'design', defaultValue: 'web', rules: { format: { preset: 'upper' } } },
      { key: 'etiquetas', label: 'Etiquetas', type: 'select', multi: true, required: false, order: 3, origin: 'design', defaultValue: ['novo'] },
      { key: 'observacao', label: 'Observação', type: 'text', required: false, order: 4, origin: 'design', defaultValue: 'sem observação' },
      { key: 'resumo', label: 'Resumo', type: 'text', required: false, order: 5, origin: 'design', logic: { compute: "concat(situacao, '/', canal)" } },
      { key: 'prazo', label: 'Prazo', type: 'number', required: false, order: 6, origin: 'design', defaultValue: 5, logic: { derive: '1 + 1' } },
      {
        key: 'itens', label: 'Itens', type: 'number', required: false, order: 7, origin: 'design', defaultValue: 0,
        aggregation: { from: 'itensPedido', via: 'pedido', op: 'count' },
      },
      {
        key: 'protocolo', label: 'Protocolo', type: 'text', required: false, order: 8, origin: 'design', defaultValue: 'X',
        autoValue: { pattern: 'YYYY/000000', sequence: { resetBy: 'year' } },
      },
    ],
  };
  const pedidosDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([pedidos]),
  });
  const create = (repo: FakeMutationRepository, data: Record<string, unknown>, options = {}) =>
    runWorkflowUpsert({ table: 'pedidos', data }, context(), pedidosDeps(repo), options);

  it('sem seedDefaults, a criação grava só o que recebeu — quem não pede não muda', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await create(repo, { assunto: 'Aceite' });
    expect(outcome.ok).toBe(true);
    expect(repo.createCalls[0].data).not.toHaveProperty('situacao');
    expect(repo.createCalls[0].data).not.toHaveProperty('canal');
  });

  it('o campo que o pedido não traz nasce com o padrão, e passa pela regra do campo como o digitado', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await create(repo, { assunto: 'Aceite' }, { seedDefaults: true });
    expect(outcome.ok).toBe(true);
    expect(repo.createCalls[0].data).toMatchObject({ situacao: 'pendente', canal: 'WEB', etiquetas: ['novo'] });
  });

  it('o compute enxerga o padrão semeado — antes, ele calculava sobre o campo vazio', async () => {
    const repo = new FakeMutationRepository();
    await create(repo, { assunto: 'Aceite' }, { seedDefaults: true });
    expect(repo.createCalls[0].data).toMatchObject({ resumo: 'pendente/WEB' });
  });

  it('o que veio no pedido prevalece, inclusive o vazio: só o AUSENTE recebe o padrão', async () => {
    const repo = new FakeMutationRepository();
    await create(repo, { assunto: 'Aceite', situacao: 'atendido', observacao: '' }, { seedDefaults: true });
    expect(repo.createCalls[0].data).toMatchObject({ situacao: 'atendido', observacao: '' });
  });

  it('não semeia o que ninguém escreve: derivado, agregado e número sequencial', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await create(repo, { assunto: 'Aceite' }, { seedDefaults: true });
    expect(outcome.ok).toBe(true);
    const data = repo.createCalls[0].data;
    expect(data).not.toHaveProperty('prazo');
    expect(data).not.toHaveProperty('itens');
    expect(data).not.toHaveProperty('protocolo');
  });

  it('a lista semeada é uma cópia: gravar não altera a declaração da tela', async () => {
    const repo = new FakeMutationRepository();
    await create(repo, { assunto: 'Aceite' }, { seedDefaults: true });
    expect(repo.createCalls[0].data?.etiquetas).toEqual(['novo']);
    expect(repo.createCalls[0].data?.etiquetas).not.toBe(pedidos.fields.find((one) => one.key === 'etiquetas')?.defaultValue);
  });

  it('alterar não semeia: o campo ausente do registro existente continua ausente', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('pedidos', 'p1', { assunto: 'Antigo' });
    const outcome = await runWorkflowUpsert(
      { table: 'pedidos', id: 'p1', data: { assunto: 'Novo' } }, context(), pedidosDeps(repo), { seedDefaults: true },
    );
    expect(outcome).toMatchObject({ ok: true, value: { created: false } });
    expect(repo.store.get('pedidos/p1')).not.toHaveProperty('situacao');
  });

  it('com enforceRequired, o obrigatório que tem padrão deixa de recusar a criação que não o traz', async () => {
    const repo = new FakeMutationRepository();
    const without = await create(repo, { assunto: 'Aceite' }, { enforceRequired: true });
    const seeded = await create(repo, { assunto: 'Aceite' }, { enforceRequired: true, seedDefaults: true });
    expect(without).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.required', errorParams: { field: 'Situação' } });
    expect(seeded.ok).toBe(true);
  });
});

describe('validação por expressão sobre campo ausente da escrita (#63)', () => {
  const itens: SchemaScreen = {
    id: 'itens',
    titleSingular: 'Item',
    titleFieldKey: 'titulo',
    fields: [
      { key: 'titulo', label: 'Título', type: 'text', required: true, order: 0, origin: 'design' },
      {
        key: 'tipo', label: 'Tipo', type: 'select', required: true, order: 1, origin: 'design',
        options: [{ key: 'A', label: 'Detalhe' }, { key: 'S', label: 'Resumo' }],
      },
      {
        key: 'ref', label: 'Referência', type: 'text', required: false, order: 2, origin: 'design',
        logic: { validate: 'if(tipo == "A" and isEmpty(value), "Detalhe exige referência", "")' },
      },
    ],
  };
  const itensDeps = (repo: FakeMutationRepository): WorkflowMutationDeps => ({
    mutationRepository: repo,
    screenProvider: fakeScreenProvider([itens]),
  });
  const refused = { ok: false, error: '@core.automation/mutation.upsert.invalid' };

  it('a criação sem o campo é recusada como a que o manda vazio', async () => {
    const repo = new FakeMutationRepository();
    const absent = await runWorkflowUpsert({ table: 'itens', data: { tipo: 'A', titulo: 'x' } }, context(), itensDeps(repo));
    const empty = await runWorkflowUpsert({ table: 'itens', data: { tipo: 'A', titulo: 'y', ref: '' } }, context(), itensDeps(repo));
    expect(absent).toMatchObject(refused);
    expect(empty).toMatchObject(refused);
    expect(repo.createCalls).toHaveLength(0);
  });

  it('a alteração que muda o tipo sem mandar o campo é julgada sobre o registro gravado', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('itens', 'i1', { titulo: 'x', tipo: 'S' });
    repo.seed('itens', 'i2', { titulo: 'y', tipo: 'S', ref: 'R-1' });
    const missing = await runWorkflowUpsert({ table: 'itens', id: 'i1', data: { tipo: 'A' } }, context(), itensDeps(repo));
    const stored = await runWorkflowUpsert({ table: 'itens', id: 'i2', data: { tipo: 'A' } }, context(), itensDeps(repo));
    expect(missing).toMatchObject(refused);
    expect(stored.ok).toBe(true);
  });
});

describe('semente de extensão — seed', () => {
  const withActor = (): WorkflowContext => ({
    ...context(),
    actor: { userId: 'u-ana', name: 'Ana Souza', photoURL: 'https://foto/ana', via: 'ui', permissions: [] },
  });

  it('cria com a extensão como autora e a marca que tira o registro do `.saved` e da auditoria', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert({ table: 'persons', data: { name: 'Bia' } }, withActor(), deps(repo), { seed: true });
    expect(outcome.ok).toBe(true);
    const created = repo.createCalls[0].data ?? {};
    expect(created).toMatchObject({ createdBy: 'extension-seed', createdVia: 'extension-seed', updatedVia: 'extension-seed' });
    expect(created).not.toHaveProperty('createdByName');
  });

  it('nunca altera: com id, ou com o registro já lá, recusa', async () => {
    const repo = new FakeMutationRepository();
    repo.seed('persons', 'p1', { name: 'Antigo' });
    const outcome = await runWorkflowUpsert({ table: 'persons', id: 'p1', data: { name: 'Novo' } }, context(), deps(repo), { seed: true });
    expect(outcome).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.seed-create-only' });
    expect(repo.updateCalls).toHaveLength(0);
  });

  it('as regras de sempre valem: o obrigatório ausente é recusado', async () => {
    const repo = new FakeMutationRepository();
    const outcome = await runWorkflowUpsert(
      { table: 'persons', data: { apelido: 'B' } }, context(), deps(repo), { seed: true, enforceRequired: true },
    );
    expect(outcome).toMatchObject({ ok: false, error: '@core.automation/mutation.upsert.required' });
  });
});

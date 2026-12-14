import { describe, it, expect, vi } from 'vitest';
import { makeRenderDocumentUseCase } from './RenderDocumentUseCase';
import type { RenderDocumentDeps, RenderDocumentRequest } from './RenderDocumentUseCase';
import { fakeScreenProvider } from '../repositories/fakeScreenProvider';
import type { SchemaScreen } from '../schema/pathResolver';
import type { ResolvedDocumentTemplate } from '../schema/document/documentTemplate';
import type { DocumentRenderInput, IDocumentRenderer } from '../repositories/IDocumentRenderer';
import { DocumentRenderError } from '../repositories/IDocumentRenderer';
import type { DatasetLink, IDocumentRecordReader } from '../repositories/IDocumentGenerationPorts';
import type { IRecordDocumentWriter, RecordDocumentFile } from '../repositories/IRecordDocumentWriter';
import type { DownloadFileInput, IDownloadWriter } from '../repositories/IDownloadWriter';
import type { DownloadPolicy } from '../schema/document/documentDownloads';

const NOW = new Date('2026-10-17T12:00:00Z');

const fakeDownloads = (saved: DownloadFileInput[]): IDownloadWriter => ({
  save: vi.fn(async (file: DownloadFileInput) => {
    saved.push(file);
    return { id: 'dl1', name: file.name, url: 'https://dl', storagePath: 'p', contentType: file.contentType, size: 1, expiresAt: file.expiresAt };
  }),
});

const SCREENS: SchemaScreen[] = [
  {
    id: 'contracts',
    titleSingular: 'Contract',
    titleFieldKey: 'name',
    hasDocuments: true,
    fields: [
      { key: 'name', label: 'Name', type: 'text', required: true, order: 0, origin: 'custom' },
      { key: 'fee', label: 'Fee', type: 'number', required: false, order: 1, origin: 'custom' },
      { key: 'until', label: 'Until', type: 'date', required: false, order: 2, origin: 'custom' },
    ],
  },
  {
    id: 'installments',
    titleSingular: 'Installment',
    titleFieldKey: 'amount',
    fields: [
      { key: 'amount', label: 'Amount', type: 'number', required: false, order: 0, origin: 'custom' },
      { key: 'contractId', label: 'Contract', type: 'reference', refEntity: 'contracts', required: false, order: 1, origin: 'custom' },
      { key: 'dueDate', label: 'Due', type: 'date', required: false, order: 2, origin: 'custom' },
    ],
  },
  {
    id: 'notes',
    titleSingular: 'Note',
    titleFieldKey: 'name',
    fields: [{ key: 'name', label: 'Name', type: 'text', required: true, order: 0, origin: 'custom' }],
  },
] as unknown as SchemaScreen[];

const template = (overrides: Partial<ResolvedDocumentTemplate> = {}): ResolvedDocumentTemplate => ({
  key: 'receipt',
  title: 'Receipt',
  collection: 'contracts',
  format: 'markdown',
  body: '{{name}} {{formatMoney(fee)}}{{#each installments}}{{amount}}{{/each}}',
  fileName: 'Receipt {{name}}',
  datasets: [{ name: 'installments', from: 'installments', via: 'contractId' }],
  origin: 'tenant',
  ...overrides,
});

const setup = (
  templates: ResolvedDocumentTemplate[] = [template()],
  screens: SchemaScreen[] = SCREENS,
  policy: DownloadPolicy = { retentionDays: 7, automationVisibility: 'managers' },
  portalShowsDocuments: (tenantId: string, collection: string) => Promise<boolean> = async () => true,
) => {
  const rendered: DocumentRenderInput[] = [];
  const attached: RecordDocumentFile[] = [];
  const saved: DownloadFileInput[] = [];
  const downloads = fakeDownloads(saved);
  const childrenPaths: string[][] = [];
  const links: DatasetLink[] = [];
  const recordPaths: string[][] = [];
  const recordValue: { next: Record<string, unknown> } = { next: { id: 'c1', name: 'Ana/Bia', fee: 1500 } };
  const ceilings: (number | undefined)[] = [];
  const childrenOutcome: { next: Awaited<ReturnType<IDocumentRecordReader['children']>> | null } = { next: null };

  const renderer: IDocumentRenderer = {
    templateText: (one) => one.body ?? '',
    render: async (input) => {
      rendered.push(input);
      return { data: Buffer.from('%PDF'), contentType: 'application/pdf', extension: 'pdf', issues: [] };
    },
  };
  const records: IDocumentRecordReader = {
    record: async (_tenantId, _collection, recordId, paths) => {
      recordPaths.push([...paths]);
      return { ok: true, value: recordId === 'c1' ? recordValue.next : null };
    },
    children: async (_tenantId, _dataset, link, paths, _timeZone, _calendars, _reader, ceiling) => {
      links.push(link);
      childrenPaths.push([...paths]);
      ceilings.push(ceiling);
      return childrenOutcome.next ?? { ok: true, value: [{ id: 'i1', amount: 10 }] };
    },
  };
  const writer: IRecordDocumentWriter = {
    attach: vi.fn(async (file: RecordDocumentFile) => {
      attached.push(file);
      return { id: 'doc1', name: file.name, url: 'https://x', storagePath: 'p', contentType: file.contentType, size: file.data.length, sha256: 'h' };
    }),
  };
  const deps: RenderDocumentDeps = {
    templates: { resolve: async () => templates, resolveDraft: async (_tenantId, draft) => ({ ...draft, origin: 'tenant' }) },
    screens: fakeScreenProvider(screens),
    records,
    renderer,
    writer,
    downloads,
    downloadPolicyOf: async () => policy,
    now: () => NOW,
    localeOf: async () => 'pt-BR',
    timeZoneOf: async () => 'America/Sao_Paulo',
    portalShowsDocuments,
  };
  return { useCase: makeRenderDocumentUseCase(deps), rendered, attached, childrenPaths, links, recordPaths, recordValue, ceilings, childrenOutcome, writer, saved, downloads };
};

const request = (overrides: Partial<RenderDocumentRequest> = {}): RenderDocumentRequest => ({
  tenantId: 't1',
  templateKey: 'receipt',
  recordId: 'c1',
  author: { uid: 'u1', name: 'Ana', via: 'ui' },
  ...overrides,
});

describe('RenderDocumentUseCase', () => {
  it('gera, anexa na coleção física do registro, e o nome sai do modelo sem barra', async () => {
    const { useCase, attached } = setup();

    const result = await useCase.execute(request());

    expect(result.ok).toBe(true);
    expect(attached[0]).toMatchObject({ physicalCollection: 'contracts', recordId: 'c1', name: 'Receipt Ana-Bia.pdf' });
  });

  it('o escopo traz o registro e as listas, e os caminhos do laço vão para a consulta dos filhos', async () => {
    const { useCase, rendered, childrenPaths } = setup();

    await useCase.execute(request());

    expect(rendered[0].scope).toMatchObject({ name: 'Ana/Bia', installments: [{ amount: 10 }] });
    expect(childrenPaths[0]).toEqual(['amount']);
  });

  it('a função de formatação fala o idioma do ESCRITÓRIO', async () => {
    const { useCase, rendered } = setup();

    await useCase.execute(request());

    expect(String(rendered[0].evaluate('formatMoney(fee)', rendered[0].scope))).toContain('R$');
  });

  it('recusa a chave que não existe, o formato que o modelo não produz e a tela errada', async () => {
    const { useCase, writer } = setup([template({ format: 'docx', body: undefined, content: 'UEsDBA==' })]);

    expect(await useCase.execute(request({ templateKey: 'nope' })))
      .toMatchObject({ ok: false, error: '@core.documents/render.template-not-found' });
    expect(await useCase.execute(request({ output: 'pdf' })))
      .toMatchObject({ ok: false, error: '@core.documents/render.output-unsupported' });
    expect(await useCase.execute(request({ collection: 'notes' })))
      .toMatchObject({ ok: false, error: '@core.documents/render.collection-mismatch' });
    expect(writer.attach).not.toHaveBeenCalled();
  });

  it('portalShared anexa o documento já compartilhado com o portal, pela marca de sempre', async () => {
    const { useCase, attached } = setup();
    expect((await useCase.execute(request({ portalShared: true }))).ok).toBe(true);
    expect(attached[0].portalShared).toBe(true);

    const plain = setup();
    await plain.useCase.execute(request());
    expect(plain.attached[0].portalShared).toBeUndefined();
  });

  it('portalShared recusa Downloads e a tela que não mostra documentos no portal, antes de gerar', async () => {
    const downloads = setup();
    expect(await downloads.useCase.execute(request({ portalShared: true, destination: 'downloads' })))
      .toEqual({ ok: false, error: '@core.documents/render.portal-shared-destination' });
    expect(downloads.rendered).toEqual([]);

    const off = setup(undefined, undefined, undefined, async () => false);
    expect(await off.useCase.execute(request({ portalShared: true })))
      .toEqual({ ok: false, error: '@core.documents/share.portal-off', errorParams: { collection: 'contracts' } });
    expect(off.rendered).toEqual([]);
    expect(off.attached).toEqual([]);
  });

  it('recusa a tela sem aba Documentos — não há onde anexar', async () => {
    const { useCase } = setup([template({ collection: 'notes', datasets: [] })]);

    expect(await useCase.execute(request()))
      .toMatchObject({ ok: false, error: '@core.documents/render.documents-disabled' });
  });

  it('registro que não existe não vira documento vazio', async () => {
    const { useCase, writer } = setup();

    expect(await useCase.execute(request({ recordId: 'ghost' })))
      .toMatchObject({ ok: false, error: '@core.records/record.not-found' });
    expect(writer.attach).not.toHaveBeenCalled();
  });

  it('o modelo ilegível volta como recusa com o motivo, e nada é anexado', async () => {
    const { writer } = setup();
    const broken = makeRenderDocumentUseCase({
      templates: { resolve: async () => [template()], resolveDraft: async () => null },
      screens: fakeScreenProvider(SCREENS),
      records: { record: async () => ({ ok: true, value: { id: 'c1' } }), children: async () => ({ ok: true, value: [] }) },
      renderer: {
        templateText: () => '',
        render: async () => { throw new DocumentRenderError('@core.documents/render.docx-template', { detail: 'x' }); },
      },
      writer,
      downloads: fakeDownloads([]),
      downloadPolicyOf: async () => ({ retentionDays: 7, automationVisibility: 'managers' }),
      localeOf: async () => 'en',
      timeZoneOf: async () => 'UTC',
    });

    expect(await broken.execute(request()))
      .toEqual({ ok: false, error: '@core.documents/render.docx-template', errorParams: { detail: 'x' } });
    expect(writer.attach).not.toHaveBeenCalled();
  });

  /**
   * A entidade que saiu do kernel tem DUAS telas sobre a mesma coleção: a âncora `cases`, que só existe
   * para as rules e nasce sem aba nenhuma, e a tela da extensão que o escritório usa. O modelo aponta
   * a coleção física desde que o `screenSourceId` passou a resolver para ela — e a âncora não pode
   * responder pela aba que a outra mostra.
   */
  it('gera na coleção descrita por uma tela de extensão, mesmo com a âncora das rules ao lado', async () => {
    const anchor = {
      id: 'cases',
      origin: 'builtin',
      titleSingular: 'cases',
      titleFieldKey: 'name',
      hasDocuments: false,
      fields: [],
    } as unknown as SchemaScreen;
    const extension = { ...SCREENS[0], id: 'processos', collection: 'cases', origin: 'plugin' } as SchemaScreen;
    const casesTemplate = template({ collection: 'cases', datasets: [] });

    for (const screens of [[anchor, extension], [extension, anchor]]) {
      const { useCase, attached } = setup([casesTemplate], screens);

      expect(await useCase.execute(request())).toMatchObject({ ok: true });
      expect(attached.at(-1)).toMatchObject({ physicalCollection: 'cases', recordId: 'c1' });
    }
  });

  it('a pré-visualização mescla o texto pela mesma preparação, sem montar arquivo nem anexar', async () => {
    const { useCase, rendered, attached } = setup([template({ body: '**{{name}}** {{#each installments}}{{amount}};{{/each}}{{missing.deep()}}' })]);

    const result = await useCase.preview(request());

    expect(result).toMatchObject({ ok: true, fileName: 'Receipt Ana-Bia', output: 'pdf' });
    if (!result.ok) return;
    expect(result.text).toContain('Ana/Bia');
    expect(result.text).toContain('10;');
    expect(rendered).toHaveLength(0);
    expect(attached).toHaveLength(0);
  });

  it('a pré-visualização recusa como a geração recusa', async () => {
    const { useCase } = setup();

    expect(await useCase.preview(request({ recordId: 'ghost' })))
      .toEqual({ ok: false, error: '@core.records/record.not-found' });
  });

  describe('destino Downloads', () => {
    const SCREENS_WITHOUT_TAB = SCREENS.map((one) => ({ ...one, hasDocuments: false }));

    it('vai para Downloads sem exigir a aba Documentos, com o dono e o vencimento do escritório', async () => {
      const { useCase, attached, saved } = setup([template()], SCREENS_WITHOUT_TAB);

      const result = await useCase.execute(request({ destination: 'downloads' }));

      expect(result).toMatchObject({ ok: true, destination: 'downloads', document: { id: 'dl1' } });
      expect(attached).toHaveLength(0);
      expect(saved[0]).toMatchObject({
        ownerId: 'u1',
        visibility: 'owner',
        templateKey: 'receipt',
        origin: { collection: 'contracts', recordId: 'c1' },
        expiresAt: new Date('2026-10-24T12:00:00Z'),
      });
    });

    it('o destino do modelo vale quando quem pede não diz, e o pedido vence o modelo', async () => {
      const { useCase, attached, saved } = setup([template({ destination: 'downloads' })]);

      await useCase.execute(request());
      expect(saved).toHaveLength(1);

      await useCase.execute(request({ destination: 'record' }));
      expect(attached).toHaveLength(1);
    });

    it('a retenção é a do pedido, depois a do modelo, depois a do escritório — e 0 não expira', async () => {
      const { useCase, saved } = setup([template({ retentionDays: 30 })]);

      await useCase.execute(request({ destination: 'downloads' }));
      await useCase.execute(request({ destination: 'downloads', expiresInDays: 0 }));

      expect(saved[0].expiresAt).toEqual(new Date('2026-11-16T12:00:00Z'));
      expect(saved[1].expiresAt).toBeNull();
    });

    it('a automação sem pessoa não tem dono, e a visibilidade é a configurada pelo escritório', async () => {
      const { useCase, saved } = setup([template()], SCREENS, { retentionDays: 7, automationVisibility: 'everyone' });

      await useCase.execute(request({ destination: 'downloads', author: { uid: 'workflow-engine', name: null, via: 'automation' } }));

      expect(saved[0]).toMatchObject({ ownerId: null, visibility: 'everyone' });
    });

    it('anexar ao registro sem a aba continua sendo recusa — o motor não troca o destino sozinho', async () => {
      const { useCase, saved } = setup([template()], SCREENS_WITHOUT_TAB);

      expect(await useCase.execute(request({ destination: 'record' })))
        .toMatchObject({ ok: false, error: '@core.documents/render.documents-disabled' });
      expect(saved).toHaveLength(0);
    });

    it('cobrando permissão, Downloads pede a leitura e o registro pede a edição', async () => {
      const { useCase } = setup();
      const charged = { chargePermissions: true, permissions: ['contracts.read', 'installments.read'] };

      expect(await useCase.execute(request({ ...charged, destination: 'downloads' })))
        .toMatchObject({ ok: true });
      expect(await useCase.execute(request({ ...charged, destination: 'record' })))
        .toMatchObject({
          ok: false,
          error: '@core.access/permission.denied',
          errorParams: { permission: 'contracts.update | contracts.attach' },
        });
    });

    it('quem só anexa (`.attach`, #35) gera na aba, mas não entrega ao portal — compartilhar é editar', async () => {
      const { useCase, attached } = setup();
      const charged = { chargePermissions: true, permissions: ['contracts.read', 'contracts.attach', 'installments.read'] };

      expect(await useCase.execute(request({ ...charged, destination: 'record' })))
        .toMatchObject({ ok: true, destination: 'record' });
      expect(await useCase.execute(request({ ...charged, destination: 'record', portalShared: true })))
        .toMatchObject({ ok: false, error: '@core.access/permission.denied', errorParams: { permission: 'contracts.update' } });
      expect(attached).toHaveLength(1);
    });
  });

  describe('a leitura do que o modelo atravessa (#146)', () => {
    const CLIENT_SCREENS: SchemaScreen[] = [
      ...SCREENS.map((one) => (one.id === 'contracts'
        ? { ...one, fields: [...one.fields, { key: 'client', label: 'Client', type: 'reference', refEntity: 'clients', required: false, order: 3, origin: 'custom' }] }
        : one.id === 'installments'
          ? { ...one, fields: [...one.fields, { key: 'bank', label: 'Bank', type: 'reference', refEntity: 'banks', required: false, order: 3, origin: 'custom' }] }
          : one)),
      { id: 'clients', titleSingular: 'Client', titleFieldKey: 'name', fields: [{ key: 'name', label: 'Name', type: 'text', required: true, order: 0, origin: 'custom' }] },
      { id: 'banks', titleSingular: 'Bank', titleFieldKey: 'name', fields: [{ key: 'name', label: 'Name', type: 'text', required: true, order: 0, origin: 'custom' }] },
    ] as unknown as SchemaScreen[];
    const downloads = { chargePermissions: true, destination: 'downloads' as const };

    it('quem lê o registro e não a tela da lista não recebe as linhas dela — nem lê nada', async () => {
      const { useCase, saved, links, recordPaths } = setup();

      expect(await useCase.execute(request({ ...downloads, permissions: ['contracts.read'] })))
        .toEqual({ ok: false, error: '@core.access/permission.denied', errorParams: { permission: 'installments.read' } });
      expect(saved).toHaveLength(0);
      expect(links).toHaveLength(0);
      expect(recordPaths).toHaveLength(0);
      expect(await useCase.execute(request({ ...downloads, permissions: ['contracts.read', 'installments.read'] })))
        .toMatchObject({ ok: true });
    });

    it('a pré-visualização cobra a mesma leitura', async () => {
      const { useCase } = setup();
      const asked = { tenantId: 't1', templateKey: 'receipt', recordId: 'c1', chargePermissions: true };

      expect(await useCase.preview({ ...asked, permissions: ['contracts.read'] }))
        .toMatchObject({ ok: false, errorParams: { permission: 'installments.read' } });
      expect(await useCase.preview({ ...asked, permissions: ['contracts.read', 'installments.read'] }))
        .toMatchObject({ ok: true });
    });

    it('a referência no texto e a que o laço da lista atravessa são cobradas', async () => {
      const body = '{{client.name}}{{#each installments}}{{bank.name}}{{/each}}';
      const { useCase } = setup([template({ body })], CLIENT_SCREENS);
      const base = ['contracts.read', 'installments.read'];

      expect(await useCase.execute(request({ ...downloads, permissions: base })))
        .toMatchObject({ ok: false, errorParams: { permission: 'clients.read' } });
      expect(await useCase.execute(request({ ...downloads, permissions: [...base, 'clients.read'] })))
        .toMatchObject({ ok: false, errorParams: { permission: 'banks.read' } });
      expect(await useCase.execute(request({ ...downloads, permissions: [...base, 'clients.read', 'banks.read'] })))
        .toMatchObject({ ok: true });
    });

    it('a condição da lista que passa por uma referência é cobrada; a que compara o id do registro, não', async () => {
      const datasets = [{
        name: 'installments',
        from: 'installments',
        where: [
          { path: 'contractId', op: 'eq' as const, value: { field: 'id' } },
          { path: 'bank.name', op: 'eq' as const, value: { literal: 'X' } },
        ],
      }];
      const { useCase } = setup([template({ datasets })], CLIENT_SCREENS);

      expect(await useCase.execute(request({ ...downloads, permissions: ['contracts.read', 'installments.read'] })))
        .toMatchObject({ ok: false, errorParams: { permission: 'banks.read' } });
    });

    it('quem só anexa (`.attach`) gera com a leitura da lista, sem precisar ler o próprio registro', async () => {
      const { useCase } = setup();

      expect(await useCase.execute(request({ chargePermissions: true, destination: 'record', permissions: ['contracts.attach', 'installments.read'] })))
        .toMatchObject({ ok: true, destination: 'record' });
    });

    it('a automação gera como o motor: nada é cobrado', async () => {
      const { useCase } = setup([template({ body: '{{client.name}}' })], CLIENT_SCREENS);

      expect(await useCase.execute(request({ destination: 'downloads', permissions: [] }))).toMatchObject({ ok: true });
    });
  });

  describe('modelo de dados (payload)', () => {
    const receipt = (overrides: Partial<ResolvedDocumentTemplate> = {}) => template({
      key: 'payment-receipt',
      source: 'payload',
      collection: '',
      datasets: undefined,
      body: '{{payer}} {{formatMoney(amount)}} {{contract.name}}{{#each items}}{{description}}{{/each}}',
      fileName: 'Receipt {{payer}}',
      parameters: [
        { key: 'payer', label: 'Payer', type: 'String', required: true },
        { key: 'amount', label: 'Amount', type: 'Number' },
        { key: 'contract', label: 'Contract', type: 'EntityReference', entityType: 'contracts' },
        { key: 'items', label: 'Items', type: 'Object', list: true, fields: [{ key: 'description', label: 'Description', type: 'String' }] },
      ],
      sample: { payer: 'Sample', amount: 1 },
      ...overrides,
    });
    const payload = { payer: 'Ana', amount: 10, contract: 'c1', items: [{ description: 'Fee' }] };

    it('gera em Downloads com o payload no escopo', async () => {
      const { useCase, rendered, saved } = setup([receipt()]);

      const result = await useCase.execute(request({ templateKey: 'payment-receipt', recordId: undefined, payload }));

      expect(result).toMatchObject({ ok: true, destination: 'downloads' });
      expect(rendered[0].scope).toMatchObject({ payer: 'Ana', amount: 10, items: [{ description: 'Fee' }] });
      expect(saved[0]).toMatchObject({ name: 'Receipt Ana.pdf', templateKey: 'payment-receipt' });
    });

    it('a referência é hidratada: o payload traz o id e o modelo lê o registro apontado', async () => {
      const { useCase, rendered } = setup([receipt()]);

      await useCase.execute(request({ templateKey: 'payment-receipt', recordId: undefined, payload }));

      expect(rendered[0].scope.contract).toMatchObject({ id: 'c1', name: 'Ana/Bia' });
    });

    it('a referência que não existe é recusa, e não um campo vazio', async () => {
      const { useCase, saved } = setup([receipt()]);

      expect(await useCase.execute(request({ templateKey: 'payment-receipt', recordId: undefined, payload: { ...payload, contract: 'ghost' } })))
        .toMatchObject({ ok: false, error: '@core.documents/render.payload-reference-not-found', errorParams: { key: 'contract', id: 'ghost' } });
      expect(saved).toHaveLength(0);
    });

    it('o contrato é cobrado: o parâmetro obrigatório ausente recusa', async () => {
      const { useCase } = setup([receipt()]);

      expect(await useCase.execute(request({ templateKey: 'payment-receipt', recordId: undefined, payload: { amount: 1 } })))
        .toMatchObject({ ok: false, error: '@core.automation/parameter.required' });
    });

    it('registro no lugar do payload, payload ausente e destino no registro são recusas', async () => {
      const { useCase } = setup([receipt()]);
      const asked = { templateKey: 'payment-receipt' };

      expect(await useCase.execute(request({ ...asked, payload })))
        .toMatchObject({ ok: false, error: '@core.documents/render.payload-template-record' });
      expect(await useCase.execute(request({ ...asked, recordId: undefined })))
        .toMatchObject({ ok: false, error: '@core.documents/render.payload-missing' });
      expect(await useCase.execute(request({ ...asked, recordId: undefined, payload, destination: 'record' })))
        .toMatchObject({ ok: false, error: '@core.documents/render.payload-destination' });
    });

    it('cobrando permissão: gerar de dados pede documents.generate, e ler a referência pede a leitura dela', async () => {
      const { useCase } = setup([receipt()]);
      const asked = { templateKey: 'payment-receipt', recordId: undefined, payload, chargePermissions: true };

      expect(await useCase.execute(request({ ...asked, permissions: ['contracts.read'] })))
        .toMatchObject({ ok: false, errorParams: { permission: 'documents.generate' } });
      expect(await useCase.execute(request({ ...asked, permissions: ['documents.generate'] })))
        .toMatchObject({ ok: false, errorParams: { permission: 'contracts.read' } });
      expect(await useCase.execute(request({ ...asked, permissions: ['documents.generate', 'contracts.read'] })))
        .toMatchObject({ ok: true });
    });

    it('a referência que o modelo atravessa a partir do registro apontado também é cobrada (#146)', async () => {
      const screens = [
        ...SCREENS.map((one) => (one.id === 'contracts'
          ? { ...one, fields: [...one.fields, { key: 'client', label: 'Client', type: 'reference', refEntity: 'clients', required: false, order: 3, origin: 'custom' }] }
          : one)),
        { id: 'clients', titleSingular: 'Client', titleFieldKey: 'name', fields: [{ key: 'name', label: 'Name', type: 'text', required: true, order: 0, origin: 'custom' }] },
      ] as unknown as SchemaScreen[];
      const { useCase } = setup([receipt({ body: '{{contract.client.name}}' })], screens);
      const asked = { templateKey: 'payment-receipt', recordId: undefined, payload, chargePermissions: true };

      expect(await useCase.execute(request({ ...asked, permissions: ['documents.generate', 'contracts.read'] })))
        .toMatchObject({ ok: false, errorParams: { permission: 'clients.read' } });
      expect(await useCase.execute(request({ ...asked, permissions: ['documents.generate', 'contracts.read', 'clients.read'] })))
        .toMatchObject({ ok: true });
    });

    describe('o dono do documento (belongsTo)', () => {
      const asked = { templateKey: 'payment-receipt', recordId: undefined, payload };

      it('com destino no registro, anexa ao registro que o parâmetro aponta', async () => {
        const { useCase, attached, saved } = setup([receipt()]);

        const result = await useCase.execute(request({ ...asked, belongsTo: 'contract', destination: 'record' }));

        expect(result).toMatchObject({ ok: true, destination: 'record' });
        expect(attached[0]).toMatchObject({ physicalCollection: 'contracts', recordId: 'c1', name: 'Receipt Ana.pdf' });
        expect(saved).toHaveLength(0);
      });

      it('em Downloads, o dono vira a origem do item', async () => {
        const { useCase, saved } = setup([receipt({ parameters: [
          { key: 'payer', label: 'Payer', type: 'String', required: true },
          { key: 'note', label: 'Note', type: 'EntityReference', entityType: 'notes' },
          { key: 'contract', label: 'Contract', type: 'EntityReference', entityType: 'contracts' },
        ] })]);

        await useCase.execute(request({ ...asked, payload: { payer: 'Ana', note: 'c1', contract: 'c1' }, belongsTo: 'contract' }));

        expect(saved[0].origin).toEqual({ collection: 'contracts', recordId: 'c1' });
      });

      it('sem belongsTo, a primeira referência única preenchida é a origem sugerida — e não autoriza anexar', async () => {
        const { useCase, saved } = setup([receipt()]);

        await useCase.execute(request(asked));
        expect(saved[0].origin).toEqual({ collection: 'contracts', recordId: 'c1' });

        await useCase.execute(request({ ...asked, payload: { payer: 'Ana' } }));
        expect(saved[1].origin).toBeUndefined();

        expect(await useCase.execute(request({ ...asked, destination: 'record' })))
          .toMatchObject({ ok: false, error: '@core.documents/render.payload-destination' });
      });

      it('nomear o que não é referência única, ou uma referência vazia, é recusa', async () => {
        const { useCase } = setup([receipt()]);

        expect(await useCase.execute(request({ ...asked, belongsTo: 'items', destination: 'record' })))
          .toMatchObject({ ok: false, error: '@core.documents/render.belongs-to-invalid', errorParams: { parameter: 'items' } });
        expect(await useCase.execute(request({ ...asked, belongsTo: 'ghost' })))
          .toMatchObject({ ok: false, error: '@core.documents/render.belongs-to-invalid' });
        expect(await useCase.execute(request({ ...asked, payload: { payer: 'Ana' }, belongsTo: 'contract' })))
          .toMatchObject({ ok: false, error: '@core.documents/render.belongs-to-empty' });
      });

      it('a tela dona precisa da aba Documentos', async () => {
        const { useCase, attached } = setup([receipt({ parameters: [
          { key: 'payer', label: 'Payer', type: 'String', required: true },
          { key: 'note', label: 'Note', type: 'EntityReference', entityType: 'notes' },
        ] })]);

        expect(await useCase.execute(request({ ...asked, payload: { payer: 'Ana', note: 'c1' }, belongsTo: 'note', destination: 'record' })))
          .toMatchObject({ ok: false, error: '@core.documents/render.documents-disabled', errorParams: { collection: 'notes' } });
        expect(attached).toHaveLength(0);
      });

      it('cobrando permissão, anexar pede a edição do registro dono, além de gerar e ler', async () => {
        const { useCase } = setup([receipt()]);
        const charged = { ...asked, belongsTo: 'contract', destination: 'record' as const, chargePermissions: true };

        expect(await useCase.execute(request({ ...charged, permissions: ['documents.generate', 'contracts.read'] })))
          .toMatchObject({ ok: false, errorParams: { permission: 'contracts.update | contracts.attach' } });
        expect(await useCase.execute(request({ ...charged, permissions: ['documents.generate', 'contracts.read', 'contracts.attach'] })))
          .toMatchObject({ ok: true, destination: 'record' });
        expect(await useCase.execute(request({ ...charged, permissions: ['documents.generate', 'contracts.read', 'contracts.update'] })))
          .toMatchObject({ ok: true, destination: 'record' });
      });

      it('no modelo de registro, belongsTo é recusa: o documento já pertence ao registro', async () => {
        const { useCase } = setup();

        expect(await useCase.execute(request({ belongsTo: 'contract' })))
          .toMatchObject({ ok: false, error: '@core.documents/render.belongs-to-record-template' });
      });
    });

    it('a pré-visualização sem payload mescla o exemplo do modelo', async () => {
      const { useCase } = setup([receipt({ body: '{{payer}}', parameters: [] })]);

      expect(await useCase.preview({ tenantId: 't1', templateKey: 'payment-receipt' }))
        .toMatchObject({ ok: true, text: 'Sample' });
    });
  });

  describe('pré-visualização do rascunho', () => {
    it('mescla o modelo como está no editor, sem precisar gravá-lo', async () => {
      const { useCase } = setup([template()]);

      expect(await useCase.preview({ tenantId: 't1', templateKey: '', recordId: 'c1', draft: template({ body: 'Draft {{name}}', datasets: [] }) }))
        .toMatchObject({ ok: true, text: 'Draft Ana/Bia' });
    });

    it('gerar ignora o rascunho: arquivo é sempre de um modelo gravado', async () => {
      const { useCase, rendered } = setup([template()]);

      await useCase.execute(request({ draft: template({ body: 'Draft' }) }));

      expect(rendered[0].template.body).not.toBe('Draft');
    });

    it('pré-visualizar dados não cobra a permissão de gerar, mas cobra a leitura do registro apontado', async () => {
      const draft = template({
        key: 'x',
        source: 'payload',
        collection: '',
        datasets: undefined,
        body: '{{contract.name}}',
        parameters: [{ key: 'contract', label: 'Contract', type: 'EntityReference', entityType: 'contracts' }],
      });
      const { useCase } = setup([]);
      const asked = { tenantId: 't1', templateKey: '', draft, payload: { contract: 'c1' }, chargePermissions: true };

      expect(await useCase.preview({ ...asked, permissions: ['contracts.read'] })).toMatchObject({ ok: true, text: 'Ana/Bia' });
      expect(await useCase.preview({ ...asked, permissions: [] }))
        .toMatchObject({ ok: false, errorParams: { permission: 'contracts.read' } });
    });
  });

  it('o teto da lista vai pelo formato: 100 no Markdown, 10.000 no arquivo de leiaute (#47)', async () => {
    const markdown = setup();
    await markdown.useCase.execute(request());
    expect(markdown.ceilings).toEqual([100]);

    const text = setup([template({ format: 'text', outputs: ['txt'], body: '{{#each installments}}{{amount}}{{/each}}' })]);
    await text.useCase.execute(request({ output: 'txt' }));
    expect(text.ceilings).toEqual([10_000]);
  });

  describe('a lista longa no PDF (#129)', () => {
    const longList = (overrides: Partial<ResolvedDocumentTemplate> = {}) => template({
      datasets: [{ name: 'installments', from: 'installments', via: 'contractId', limit: 10_000 }],
      ...overrides,
    });

    it('o limit acima de 100 pede a lista inteira, até 10.000; o limit até 100 segue na consulta única', async () => {
      const long = setup([longList()]);
      expect(await long.useCase.execute(request())).toMatchObject({ ok: true });
      expect(long.ceilings).toEqual([10_000]);
      expect(long.rendered[0]?.output).toBe('pdf');

      const short = setup([template({ datasets: [{ name: 'installments', from: 'installments', via: 'contractId', limit: 5 }] })]);
      await short.useCase.execute(request());
      expect(short.ceilings).toEqual([100]);
    });

    it('DOCX é recusado pelo nome da lista, antes de ler qualquer registro', async () => {
      const { useCase, ceilings, rendered } = setup([longList()]);
      expect(await useCase.execute(request({ output: 'docx' }))).toMatchObject({
        ok: false,
        error: '@core.documents/render.long-list-pdf-only',
        errorParams: { name: 'installments', max: '100' },
      });
      expect(ceilings).toEqual([]);
      expect(rendered).toEqual([]);
    });
  });

  describe('total de páginas e rodapé (#129, fase 2)', () => {
    const paged = template({ body: 'Contains {{__pageCount}} pages. {{name}}', footer: 'Page {{__pageNumber}}' });

    it('DOCX é recusado com o motivo, antes de ler qualquer registro', async () => {
      const { useCase, ceilings, rendered } = setup([paged]);
      expect(await useCase.execute(request({ output: 'docx' })))
        .toMatchObject({ ok: false, error: '@core.documents/render.page-layout-pdf-only' });
      expect(ceilings).toEqual([]);
      expect(rendered).toEqual([]);
    });

    it('a prévia mostra a marca no lugar do total — ela não pagina, e um zero pareceria o valor', async () => {
      const { useCase } = setup([paged]);
      const result = await useCase.preview(request());
      expect(result).toMatchObject({ ok: true });
      if (!result.ok) return;
      expect(result.text).toContain('Contains \\{\\{\\_\\_pageCount\\}\\} pages.');
      expect(result.issues).toEqual([]);
    });
  });

  it('a lista acima do teto chega com a frase própria, e nada é gerado (#47)', async () => {
    const { useCase, childrenOutcome, rendered, attached } = setup();
    childrenOutcome.next = {
      ok: false,
      error: '@core.documents/render.dataset-too-large',
      errorParams: { name: 'installments', max: '10000' },
    };

    expect(await useCase.execute(request())).toMatchObject({
      ok: false,
      error: '@core.documents/render.dataset-too-large',
      errorParams: { name: 'installments', max: '10000' },
    });
    expect(rendered).toEqual([]);
    expect(attached).toEqual([]);
  });
});

describe('RenderDocumentUseCase — condições da lista (#134)', () => {
  const conditioned = template({
    datasets: [{
      name: 'installments',
      from: 'installments',
      where: [
        { path: 'contractId', op: 'eq', value: { field: 'id' } },
        { path: 'dueDate', op: 'lte', value: { field: 'until' } },
      ],
    }],
  });

  it('as condições vão ao leitor com os valores do registro, e o campo lido entra nos caminhos do registro', async () => {
    const { useCase, links, recordPaths, recordValue } = setup([conditioned]);
    recordValue.next = { id: 'c1', name: 'Ana', fee: 1, until: new Date('2026-11-30T12:00:00.000Z') };

    const result = await useCase.execute(request());

    expect(result.ok).toBe(true);
    expect(recordPaths[0]).toContain('until');
    expect(links[0]).toEqual({
      recordId: 'c1',
      conditions: [
        { path: 'contractId', op: 'eq', value: 'c1', fromRecord: true },
        { path: 'dueDate', op: 'lte', value: '2026-11-30', fromRecord: true },
      ],
    });
  });

  it('o dataset só com via segue pela leitura de antes, sem condições', async () => {
    const { useCase, links } = setup();
    await useCase.execute(request());
    expect(links[0]).toEqual({ recordId: 'c1' });
  });

  it('o campo vazio no registro gera a lista vazia, sem ler os filhos', async () => {
    const { useCase, links, rendered, recordValue } = setup([conditioned]);
    recordValue.next = { id: 'c1', name: 'Ana', fee: 1, until: null };

    const result = await useCase.execute(request());

    expect(result.ok).toBe(true);
    expect(links).toEqual([]);
    expect(rendered[0].scope).toMatchObject({ installments: [] });
  });

  it('a condição sobre campo que não existe recusa, nomeando a lista e o caminho', async () => {
    const { useCase } = setup([template({
      datasets: [{ name: 'installments', from: 'installments', where: [{ path: 'missing', op: 'eq', value: { field: 'id' } }] }],
    })]);

    expect(await useCase.execute(request())).toEqual({
      ok: false,
      error: '@core.documents/render.dataset-condition-invalid',
      errorParams: { name: 'installments', path: 'missing' },
    });
  });

  it('o teto de leitura chega a quem gerou com a frase própria', async () => {
    const { useCase, childrenOutcome, recordValue } = setup([conditioned]);
    recordValue.next = { id: 'c1', name: 'Ana', fee: 1, until: new Date('2026-11-30T12:00:00.000Z') };
    childrenOutcome.next = { ok: false, error: '@core.documents/render.dataset-scan-too-large', errorParams: { name: 'installments', max: '50000' } };

    expect(await useCase.execute(request())).toEqual({
      ok: false,
      error: '@core.documents/render.dataset-scan-too-large',
      errorParams: { name: 'installments', max: '50000' },
    });
  });
});

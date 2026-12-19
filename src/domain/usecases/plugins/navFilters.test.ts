import { describe, expect, it } from 'vitest';
import type { MarketplacePlugin, ScreenModuleTemplate, TemplateField } from '../../entities/MarketplacePlugin';
import type { Contribution } from '../../schema/plugin/contribution';
import {
  NAV_BADGE_NAVIGATE_SINCE_KERNEL, NAV_FILTER_PRESENCE_SINCE_KERNEL, NAV_FILTER_RELATIVE_SINCE_KERNEL,
  NAV_FILTER_VIEWER_VIA_SINCE_KERNEL, UI_API_VERSION, UI_NAV_POINT,
} from '../../schema/ui/uiExtensionPoints';
import { FILTER_EMPTY_KEY, FILTER_FILLED_KEY } from '../../services/customFieldValues';
import {
  badgeNavigatedFields, navBadgeIssues, navFilterIssues, navFilterTokens, resolveRelativeDay, viewerViaOf,
} from './navFilters';

const FIELDS: TemplateField[] = [
  { key: 'title', label: 'Title', type: 'text', order: 0 },
  {
    key: 'status', label: 'Status', type: 'select', order: 1, filterable: true,
    options: [{ key: 'waiting', label: 'Waiting' }, { key: 'closed', label: 'Closed' }],
  },
  { key: 'urgent', label: 'Urgent', type: 'checkbox', order: 2, filterable: true },
  { key: 'dueDate', label: 'Due', type: 'date', order: 3, filterable: true },
  { key: 'stage', label: 'Stage', type: 'select', order: 4, filterable: true, lookupCollection: 'stages' },
  { key: 'notes', label: 'Notes', type: 'text', order: 5 },
  { key: 'attachment', label: 'File', type: 'file', order: 6, filterable: true },
  { key: 'owner', label: 'Owner', type: 'reference', order: 7, filterable: true, refEntity: 'people' },
  { key: 'assigneeId', label: 'Assignee', type: 'reference', order: 8, filterable: true, refEntity: 'members' },
  { key: 'reviewers', label: 'Reviewers', type: 'reference', order: 9, filterable: true, refEntity: 'members', multi: true },
  { key: 'author', label: 'Author', type: 'reference', order: 10, refEntity: 'members' },
] as TemplateField[];

const screen: ScreenModuleTemplate = {
  key: 'conversations',
  sourceId: 'com.acme.chat:conversations',
  titleSingular: 'Conversation',
  titlePlural: 'Conversations',
  icon: 'chat',
  fields: FIELDS,
  titleFieldKey: 'title',
};

const navOf = (metadata: Record<string, unknown>): Contribution => ({
  point: UI_NAV_POINT,
  id: 'waiting',
  apiVersion: UI_API_VERSION,
  metadata: { label: 'Item', icon: 'chat', order: 1, ...metadata },
});

/** O cadastro que carrega o membro (#164): `owner` aponta para ele, e ele aponta `members` por `memberId`. */
const people: ScreenModuleTemplate = {
  key: 'people',
  sourceId: 'com.acme.chat:people',
  titleSingular: 'Person',
  titlePlural: 'People',
  icon: 'person',
  fields: [
    { key: 'name', label: 'Name', type: 'text', order: 0 },
    { key: 'memberId', label: 'Member', type: 'reference', order: 1, refEntity: 'members' },
    { key: 'deputies', label: 'Deputies', type: 'reference', order: 2, refEntity: 'members', multi: true },
    { key: 'teamId', label: 'Team', type: 'reference', order: 3, refEntity: 'teams' },
  ] as TemplateField[],
  titleFieldKey: 'name',
};

const pkgWith = (contribution: Contribution, kernel = '^2.0.0'): MarketplacePlugin => ({
  summary: 'x',
  manifest: { id: 'com.acme.chat', version: '1.0.0', kernel, name: 'Chat', contributes: [contribution] },
  workflows: [],
  screens: [screen, people],
});

const messages = (metadata: Record<string, unknown>, kernel?: string): string[] =>
  navFilterIssues(pkgWith(navOf(metadata), kernel)).map((issue) => issue.message);

const PRESENCE_KERNEL = `^${NAV_FILTER_PRESENCE_SINCE_KERNEL}`;
const RELATIVE_KERNEL = `^${NAV_FILTER_RELATIVE_SINCE_KERNEL}`;
const VIA_KERNEL = `^${NAV_FILTER_VIEWER_VIA_SINCE_KERNEL}`;

describe('o filtro inicial de um item de menu', () => {
  it('aceita o mesmo recorte do selo, sobre campo filtrável e pela chave da opção', () => {
    expect(messages({
      screen: 'conversations',
      badge: { collection: 'conversations', when: 'status == "waiting"' },
      filter: [{ key: 'status', values: ['waiting'] }],
    })).toEqual([]);
  });

  it('aceita a tela do próprio pacote também pelo sourceId', () => {
    expect(messages({ screenSourceId: 'com.acme.chat:conversations', filter: [{ key: 'urgent', values: ['true'] }] }))
      .toEqual([]);
  });

  it('aceita a data pelas duas pontas do intervalo', () => {
    expect(messages({
      screen: 'conversations',
      filter: [{ key: 'dueDate', values: ['2026-10-01'] }, { key: 'dueDate:ate', values: ['2026-10-31'] }],
    })).toEqual([]);
  });

  it('sem filtro, não confere nada', () => {
    expect(messages({ screen: 'conversations' })).toEqual([]);
  });

  /** Era o defeito: a chave que a lista não reconhece abria a lista inteira, sem erro. */
  it('recusa a chave que não é de campo filtrável — nem o campo de arquivo, nem o que não existe', () => {
    for (const key of ['notes', 'attachment', 'missing', 'status:ate']) {
      expect(messages({ screen: 'conversations', filter: [{ key, values: ['x'] }] }))
        .toEqual(['@core.marketplace/issue.package.nav.filter.not-filterable']);
    }
  });

  it('recusa o rótulo no lugar da chave da opção, e o que a caixa de seleção e a data não aceitam', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'status', values: ['Waiting', 'closed'] }] }))
      .toEqual(['@core.marketplace/issue.package.nav.filter.value']);
    expect(messages({ screen: 'conversations', filter: [{ key: 'urgent', values: ['yes'] }] }))
      .toEqual(['@core.marketplace/issue.package.nav.filter.value']);
    expect(messages({ screen: 'conversations', filter: [{ key: 'dueDate', values: ['01/10/2026'] }] }))
      .toEqual(['@core.marketplace/issue.package.nav.filter.value']);
  });

  /** A lista de opções do escritório só existe na instalação: daqui não há como dizer que o valor falta. */
  it('não julga o valor de uma lista de opções do escritório', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'stage', values: ['anything'] }] })).toEqual([]);
  });

  it('recusa o filtro em item que abre uma página, e o filtro fora da forma', () => {
    expect(messages({ key: 'reports', filter: [{ key: 'status', values: ['waiting'] }] }))
      .toEqual(['@core.marketplace/issue.package.nav.filter.target']);
    for (const filter of [[], 'status', [{ key: 'status' }], [{ key: 'status', values: [] }], [{ key: '', values: ['x'] }]]) {
      expect(messages({ screen: 'conversations', filter })).toEqual(['@core.marketplace/issue.package.nav.filter.shape']);
    }
  });

  it('passa sem veredito o filtro sobre a tela de uma dependência', () => {
    expect(messages({ screenSourceId: 'com.other:tickets', filter: [{ key: 'whatever', values: ['x'] }] })).toEqual([]);
  });
});

/**
 * A fila do "que ainda não aconteceu" é um campo vazio: a fatura sem data de pagamento, o
 * chamado sem responsável. O selo a conta com `isEmpty(campo)`; sem o termo de presença, o clique abria
 * a lista inteira.
 */
describe('o termo de presença no filtro de um item de menu', () => {
  it('aceita campo vazio ou preenchido sobre data, referência e lista de opções', () => {
    expect(messages({
      screen: 'conversations',
      badge: { collection: 'conversations', when: 'isEmpty(dueDate) and isEmpty(owner)' },
      filter: [{ key: 'dueDate', empty: true }, { key: 'owner', empty: true }, { key: 'status', empty: false }],
    }, PRESENCE_KERNEL)).toEqual([]);
  });

  it('convive com o termo de valor no mesmo filtro', () => {
    expect(messages({
      screen: 'conversations',
      filter: [{ key: 'status', values: ['waiting'] }, { key: 'dueDate', empty: true }],
    }, PRESENCE_KERNEL)).toEqual([]);
  });

  /** Um kernel anterior recusa o pacote pela FORMA do filtro — o autor precisa ouvir o motivo de verdade. */
  it('exige o kernel que entende o termo', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'dueDate', empty: true }] }))
      .toEqual(['@core.marketplace/issue.package.nav.filter.kernel']);
    expect(messages({ screenSourceId: 'com.other:tickets', filter: [{ key: 'whatever', empty: true }] }))
      .toEqual(['@core.marketplace/issue.package.nav.filter.kernel']);
  });

  it('não exige kernel novo de quem só filtra por valor', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'status', values: ['waiting'] }] })).toEqual([]);
  });

  it('recusa a caixa de seleção com o motivo: ela nunca está vazia', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'urgent', empty: true }] }, PRESENCE_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.presence']);
  });

  it('recusa o campo que não é filtrável, o arquivo, o que não existe e a ponta do intervalo', () => {
    for (const key of ['notes', 'attachment', 'missing', 'dueDate:ate']) {
      expect(messages({ screen: 'conversations', filter: [{ key, empty: false }] }, PRESENCE_KERNEL))
        .toEqual(['@core.marketplace/issue.package.nav.filter.not-filterable']);
    }
  });

  it('recusa o termo com valores E presença, e a presença que não é booleana', () => {
    for (const term of [{ key: 'dueDate', empty: true, values: ['2026-10-01'] }, { key: 'dueDate', empty: 'yes' }, { empty: true }]) {
      expect(messages({ screen: 'conversations', filter: [term] }, PRESENCE_KERNEL))
        .toEqual(['@core.marketplace/issue.package.nav.filter.shape']);
    }
  });
});

/**
 * O selo pergunta por QUEM OLHA e por HOJE (`assigneeId == user.id`, `dateDiff(dueDate, today()) <= 0`);
 * sem os termos relativos, o clique abria a lista de todos, em qualquer data (#143).
 */
describe('os termos relativos no filtro de um item de menu', () => {
  it('aceita quem olha sobre referência a members, simples ou múltipla, e o dia relativo sobre data', () => {
    expect(messages({
      screen: 'conversations',
      badge: {
        collection: 'conversations',
        when: 'assigneeId == user.id and status == "waiting" and not isEmpty(dueDate) and dateDiff(dueDate, today(), "days") <= 0',
      },
      filter: [
        { key: 'assigneeId', viewer: true },
        { key: 'reviewers', viewer: true },
        { key: 'status', values: ['waiting'] },
        { key: 'dueDate', until: 'today' },
      ],
    }, RELATIVE_KERNEL)).toEqual([]);
    expect(messages({ screen: 'conversations', filter: [{ key: 'dueDate', from: 'today-30', until: 'today+7' }] }, RELATIVE_KERNEL))
      .toEqual([]);
  });

  /** Um kernel anterior recusa o pacote pela FORMA; o autor ouve o motivo de verdade, também sobre a tela de uma dependência. */
  it('exige o kernel que entende os termos relativos', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'assigneeId', viewer: true }] }, PRESENCE_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.relative-kernel']);
    expect(messages({ screenSourceId: 'com.other:tickets', filter: [{ key: 'due', until: 'today' }] }))
      .toEqual(['@core.marketplace/issue.package.nav.filter.relative-kernel']);
  });

  it('recusa quem olha sobre referência que não é a members, e sobre campo não filtrável', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'owner', viewer: true }] }, RELATIVE_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.viewer']);
    expect(messages({ screen: 'conversations', filter: [{ key: 'status', viewer: true }] }, RELATIVE_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.viewer']);
    expect(messages({ screen: 'conversations', filter: [{ key: 'author', viewer: true }] }, RELATIVE_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.not-filterable']);
  });

  it('recusa o dia relativo sobre campo que não é data, e sobre a ponta do intervalo', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'status', from: 'today' }] }, RELATIVE_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.day-field']);
    expect(messages({ screen: 'conversations', filter: [{ key: 'dueDate:ate', until: 'today' }] }, RELATIVE_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.not-filterable']);
  });

  /** O texto da ponta não depende dos campos: é conferido também sobre a tela de uma dependência. */
  it('recusa o texto que não é dia relativo, com o valor, mesmo sobre a tela de uma dependência', () => {
    for (const bound of ['2026-10-01', 'yesterday', 'today + 1', 'today+1.5', 'now']) {
      expect(navFilterIssues(pkgWith(navOf({ screenSourceId: 'com.other:tickets', filter: [{ key: 'due', until: bound }] }), RELATIVE_KERNEL)))
        .toEqual([{ message: '@core.marketplace/issue.package.nav.filter.day', messageParams: { id: 'waiting', key: 'due', value: bound } }]);
    }
  });

  it('recusa o termo que mistura formas, o viewer que não é true e o termo de dia sem ponta', () => {
    for (const term of [
      { key: 'assigneeId', viewer: true, values: ['u1'] },
      { key: 'dueDate', until: 'today', empty: false },
      { key: 'dueDate', until: 'today', viewer: true },
      { key: 'assigneeId', viewer: false },
      { key: 'assigneeId', viewer: 'me' },
      { key: 'dueDate', from: '' },
      { key: 'dueDate', from: undefined, until: undefined },
    ]) {
      expect(messages({ screen: 'conversations', filter: [term] }, RELATIVE_KERNEL))
        .toEqual(['@core.marketplace/issue.package.nav.filter.shape']);
    }
  });
});

/**
 * Quem olha pelo CADASTRO (#164): a referência aponta `people`, e é `people.memberId` que aponta o membro.
 * Sem esta forma, "os meus prazos" não se declarava quando o responsável é um registro e não um membro.
 */
describe('quem olha pelo cadastro que carrega o membro — viewer: { via }', () => {
  it('aceita a referência a uma tela cujo campo via aponta members, simples ou múltiplo', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'owner', viewer: { via: 'memberId' } }] }, VIA_KERNEL)).toEqual([]);
    expect(messages({ screen: 'conversations', filter: [{ key: 'owner', viewer: { via: 'deputies' } }] }, VIA_KERNEL)).toEqual([]);
  });

  it('exige o kernel que entende via — e só ele, que já é posterior ao dos termos relativos', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'owner', viewer: { via: 'memberId' } }] }, RELATIVE_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.viewer-via.kernel']);
    expect(messages({ screen: 'conversations', filter: [{ key: 'owner', viewer: { via: 'memberId' } }, { key: 'dueDate', until: 'today' }] }))
      .toEqual(['@core.marketplace/issue.package.nav.filter.viewer-via.kernel']);
  });

  it('recusa via sobre referência a members (ali é viewer: true) e sobre campo que não é referência', () => {
    expect(messages({ screen: 'conversations', filter: [{ key: 'assigneeId', viewer: { via: 'memberId' } }] }, VIA_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.viewer-via.field']);
    expect(messages({ screen: 'conversations', filter: [{ key: 'status', viewer: { via: 'memberId' } }] }, VIA_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.viewer-via.field']);
    expect(messages({ screen: 'conversations', filter: [{ key: 'author', viewer: { via: 'memberId' } }] }, VIA_KERNEL))
      .toEqual(['@core.marketplace/issue.package.nav.filter.not-filterable']);
  });

  it('recusa via que não é campo do cadastro, ou que não aponta members, dizendo qual cadastro', () => {
    for (const via of ['nope', 'teamId', 'name']) {
      expect(navFilterIssues(pkgWith(navOf({ screen: 'conversations', filter: [{ key: 'owner', viewer: { via } }] }), VIA_KERNEL)))
        .toEqual([{
          message: '@core.marketplace/issue.package.nav.filter.viewer-via.member',
          messageParams: { id: 'waiting', key: 'owner', via, screen: 'people' },
        }]);
    }
  });

  it('acha o cadastro pela COLEÇÃO que a referência nomeia, e não pela chave da tela (#172)', () => {
    const declared: ScreenModuleTemplate = { ...people, key: 'pessoas', dataCollection: 'people' };
    const pkg = (via: string) => ({
      ...pkgWith(navOf({ screen: 'conversations', filter: [{ key: 'owner', viewer: { via } }] }), VIA_KERNEL),
      screens: [screen, declared],
    });
    expect(navFilterIssues(pkg('memberId'))).toEqual([]);
    expect(navFilterIssues(pkg('teamId')).map((issue) => issue.message))
      .toEqual(['@core.marketplace/issue.package.nav.filter.viewer-via.member']);
  });

  it('entre as telas da mesma coleção, vale a que declara o via (#172)', () => {
    const bare: ScreenModuleTemplate = { ...people, key: 'people', fields: [] };
    const declared: ScreenModuleTemplate = { ...people, key: 'pessoas', dataCollection: 'people' };
    const pkg = {
      ...pkgWith(navOf({ screen: 'conversations', filter: [{ key: 'owner', viewer: { via: 'memberId' } }] }), VIA_KERNEL),
      screens: [screen, bare, declared],
    };
    expect(navFilterIssues(pkg)).toEqual([]);
  });

  it('o cadastro de uma dependência não tem os campos à vista, e passa sem veredito', () => {
    const elsewhere: ScreenModuleTemplate = {
      ...screen,
      fields: [...FIELDS, { key: 'agent', label: 'Agent', type: 'reference', order: 11, filterable: true, refEntity: 'employees' }] as TemplateField[],
    };
    const pkg = { ...pkgWith(navOf({ screen: 'conversations', filter: [{ key: 'agent', viewer: { via: 'memberId' } }] }), VIA_KERNEL), screens: [elsewhere] };
    expect(navFilterIssues(pkg)).toEqual([]);
  });

  it('recusa pela forma o via vazio, que não é texto, ou com outra chave ao lado', () => {
    for (const viewer of [{ via: '' }, { via: 3 }, { via: 'memberId', also: 'x' }, {}, ['memberId']]) {
      expect(messages({ screen: 'conversations', filter: [{ key: 'owner', viewer }] }, VIA_KERNEL))
        .toEqual(['@core.marketplace/issue.package.nav.filter.shape']);
    }
  });

  it('viewerViaOf devolve o campo só da forma com via', () => {
    expect(viewerViaOf({ key: 'owner', viewer: { via: 'memberId' } })).toBe('memberId');
    expect(viewerViaOf({ key: 'assigneeId', viewer: true })).toBeNull();
    expect(viewerViaOf({ key: 'status', values: ['waiting'] })).toBeNull();
  });
});

/**
 * O selo que atravessa uma referência (#164). Num kernel anterior o `when` lê o id no lugar do registro e
 * conta zero, calado — por isso o pacote que admite esse kernel é recusado.
 */
describe('o selo que navega uma referência', () => {
  const badgeOf = (when: string, collection = 'conversations') =>
    navBadgeIssues(pkgWith(navOf({ screen: 'conversations', badge: { collection, when } }), RELATIVE_KERNEL))
      .map((issue) => [issue.message, issue.messageParams?.key]);

  it('recusa o when que atravessa uma referência num kernel que lê o id', () => {
    expect(badgeOf('owner.memberId == user.id')).toEqual([['@core.marketplace/issue.package.nav.badge.navigate-kernel', 'owner']]);
  });

  it('aceita no kernel que navega', () => {
    expect(navBadgeIssues(pkgWith(
      navOf({ screen: 'conversations', badge: { collection: 'conversations', when: 'owner.memberId == user.id' } }),
      `^${NAV_BADGE_NAVIGATE_SINCE_KERNEL}`,
    ))).toEqual([]);
  });

  it('não confunde user.id, campo sem ponto nem a coleção de uma dependência com navegação', () => {
    expect(badgeOf('assigneeId == user.id and status == "waiting"')).toEqual([]);
    expect(badgeOf('not contains(readBy, user.id)')).toEqual([]);
    expect(badgeOf('owner.memberId == user.id', 'tickets')).toEqual([]);
  });

  it('badgeNavigatedFields lista cada referência atravessada uma vez', () => {
    expect(badgeNavigatedFields('owner.memberId == user.id or owner.name == "x" or title == "y"', screen)).toEqual(['owner']);
  });
});

describe('resolveRelativeDay', () => {
  it('soma e subtrai dias inteiros, atravessando mês, ano e o dia bissexto', () => {
    expect(resolveRelativeDay('today', '2026-12-13')).toBe('2026-12-13');
    expect(resolveRelativeDay('today+7', '2026-12-28')).toBe('2027-01-04');
    expect(resolveRelativeDay('today-1', '2028-03-01')).toBe('2028-02-29');
    expect(resolveRelativeDay(' today-30 ', '2026-12-13')).toBe('2026-11-13');
  });

  it('devolve null para o que não é dia relativo, ou sem um hoje válido', () => {
    expect(resolveRelativeDay('2026-12-13', '2026-12-13')).toBeNull();
    expect(resolveRelativeDay('today', '13/12/2026')).toBeNull();
  });
});

describe('navFilterTokens', () => {
  const context = { viewerId: 'uid-1', today: '2026-12-13' };

  /** Daí em diante a lista não sabe que foram relativos: a barra mostra a pessoa e a data, removíveis. */
  it('traduz quem olha no id dele, e o dia relativo nas duas pontas da data', () => {
    expect(navFilterTokens([
      { key: 'assigneeId', viewer: true },
      { key: 'status', values: ['waiting'] },
      { key: 'dueDate', from: 'today-7', until: 'today' },
    ], context)).toEqual([
      { key: 'status', values: ['waiting'] },
      { key: 'assigneeId', values: ['uid-1'] },
      { key: 'dueDate', values: ['2026-12-06'] },
      { key: 'dueDate:ate', values: ['2026-12-13'] },
    ]);
  });

  it('só a ponta declarada entra', () => {
    expect(navFilterTokens([{ key: 'dueDate', until: 'today' }], context)).toEqual([{ key: 'dueDate:ate', values: ['2026-12-13'] }]);
    expect(navFilterTokens([{ key: 'dueDate', from: 'today' }], context)).toEqual([{ key: 'dueDate', values: ['2026-12-13'] }]);
  });

  it('sem o contexto do clique, ou sem quem olha, o termo relativo fica de fora', () => {
    const filter = [{ key: 'assigneeId', viewer: true as const }, { key: 'dueDate', until: 'today' }];
    expect(navFilterTokens(filter)).toEqual([]);
    expect(navFilterTokens(filter, { viewerId: '', today: '2026-12-13' })).toEqual([{ key: 'dueDate:ate', values: ['2026-12-13'] }]);
  });

  /** Os ids vêm do clique, que consultou o cadastro; daí em diante é um filtro de referência como outro. */
  it('traduz o via nos registros do cadastro que apontam quem olha, sem repetir', () => {
    expect(navFilterTokens([{ key: 'owner', viewer: { via: 'memberId' } }], { ...context, viewerLinks: { owner: ['p1', 'p2', 'p1'] } }))
      .toEqual([{ key: 'owner', values: ['p1', 'p2'] }]);
  });

  it('sem registro ligado a quem olha, o termo via fica de fora — nunca o id do membro numa referência a outra tela', () => {
    expect(navFilterTokens([{ key: 'owner', viewer: { via: 'memberId' } }], context)).toEqual([]);
    expect(navFilterTokens([{ key: 'owner', viewer: { via: 'memberId' } }], { ...context, viewerLinks: { owner: [] } })).toEqual([]);
  });

  it('o termo de valor passa como está', () => {
    expect(navFilterTokens([{ key: 'status', values: ['waiting'] }])).toEqual([{ key: 'status', values: ['waiting'] }]);
  });

  it('os termos de presença se juntam nos dois filtros da tela, pela chave do campo', () => {
    expect(navFilterTokens([
      { key: 'dueDate', empty: true },
      { key: 'status', values: ['waiting'] },
      { key: 'owner', empty: true },
      { key: 'title', empty: false },
      { key: 'dueDate', empty: true },
    ])).toEqual([
      { key: 'status', values: ['waiting'] },
      { key: FILTER_EMPTY_KEY, values: ['dueDate', 'owner'] },
      { key: FILTER_FILLED_KEY, values: ['title'] },
    ]);
  });

  /** Um token sem `values` derrubaria a barra de filtros, que o lê como lista. */
  it('descarta o termo fora das duas formas', () => {
    const malformed = [{ key: 'status' }, { key: 'dueDate', empty: true, values: ['x'] }] as never[];
    expect(navFilterTokens(malformed)).toEqual([]);
  });
});

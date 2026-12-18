import { describe, expect, it } from 'vitest';
import { badgeNavigationPlan, countBadgeRecords } from './useNavBadgeCount';
import type { EntityRecord } from '../../domain/entities';
import type { FieldDefinition } from '../../domain/entities/entitySchemas';
import { createSchemaContext, type SchemaScreen } from '../../domain/schema/pathResolver';

const record = (values: Record<string, unknown>): EntityRecord => ({
  id: String(values.id ?? 'r1'),
  tenantId: 't1',
  collection: 'pushes',
  createdAt: new Date(),
  createdBy: 'u1',
  updatedAt: new Date(),
  ...values,
} as EntityRecord);

const pushes = [
  record({ id: '1', status: 'pending' }),
  record({ id: '2', status: 'pending' }),
  record({ id: '3', status: 'reviewed' }),
  record({ id: '4', status: 'archived' }),
];

describe('countBadgeRecords', () => {
  it('conta só os registros que satisfazem a expressão', () => {
    expect(countBadgeRecords(pushes, { collection: 'pushes', when: 'status == "pending"' })).toBe(2);
    expect(countBadgeRecords(pushes, { collection: 'pushes', when: 'status != "archived"' })).toBe(3);
  });

  it('sem expressão, conta todos', () => {
    expect(countBadgeRecords(pushes, { collection: 'pushes' })).toBe(4);
    expect(countBadgeRecords(pushes, { collection: 'pushes', when: '   ' })).toBe(4);
  });

  /**
   * Expressão quebrada não pode derrubar o menu: o selo some, e a barra lateral continua de pé. É a
   * mesma tolerância de `hiddenWhen` numa Action, e pelo mesmo motivo — a declaração vem de fora.
   */
  it('expressão inválida não estoura: conta zero', () => {
    expect(countBadgeRecords(pushes, { collection: 'pushes', when: 'status ==' })).toBe(0);
    expect(countBadgeRecords(pushes, { collection: 'pushes', when: 'campoQueNaoExiste' })).toBe(0);
  });

  it('coleção vazia conta zero', () => {
    expect(countBadgeRecords([], { collection: 'pushes', when: 'status == "pending"' })).toBe(0);
  });
});

/**
 * O selo PESSOAL através do cadastro (#164): o responsável do prazo é um registro de `people`, e é
 * `people.memberId` que aponta o membro. Sem navegar, `responsibleId.memberId` lia um id e o selo contava
 * zero para todo mundo.
 */
describe('o selo que atravessa uma referência', () => {
  const field = (overrides: Partial<FieldDefinition> & Pick<FieldDefinition, 'key'>): FieldDefinition => ({
    label: overrides.key, origin: 'design', type: 'text', required: false, order: 0, ...overrides,
  });
  const screen = (id: string, fields: FieldDefinition[]): SchemaScreen => ({
    id, collection: id, titleSingular: id, titleFieldKey: fields[0]?.key ?? 'title', fields,
  });
  const schema = createSchemaContext([
    screen('deadlines', [
      field({ key: 'title' }),
      field({ key: 'status' }),
      field({ key: 'responsibleId', type: 'reference', refEntity: 'people' }),
      field({ key: 'reviewerIds', type: 'reference', refEntity: 'people', multi: true }),
    ]),
    screen('people', [field({ key: 'name' }), field({ key: 'memberId', type: 'reference', refEntity: 'members' })]),
  ]);
  const people: Record<string, Record<string, unknown>> = {
    p1: { name: 'Ana', memberId: 'ana' },
    p2: { name: 'Bia', memberId: 'bia' },
  };
  const lookup = (collection: string, id: string) => (collection === 'people' ? people[id] ?? null : null);
  const deadlines = [
    record({ id: 'd1', collection: 'deadlines', status: 'pending', responsibleId: 'p1' }),
    record({ id: 'd2', collection: 'deadlines', status: 'pending', responsibleId: 'p2' }),
    record({ id: 'd3', collection: 'deadlines', status: 'done', responsibleId: 'p1' }),
    record({ id: 'd4', collection: 'deadlines', status: 'pending', responsibleId: 'p-apagado' }),
    record({ id: 'd5', collection: 'deadlines', status: 'pending' }),
  ];
  const badge = { collection: 'deadlines', when: 'responsibleId.memberId == user.id and status == "pending"' };
  const viewer = (id: string) => ({ id, name: id, permissions: [] });
  const count = (who: string, readable = lookup) => {
    const plan = badgeNavigationPlan(schema, badge);
    return countBadgeRecords(deadlines, badge, viewer(who), plan ? { plan, lookup: readable } : null);
  };

  it('conta por quem olha através do cadastro', () => {
    expect(count('ana')).toBe(1);
    expect(count('bia')).toBe(1);
    expect(count('caio')).toBe(0);
  });

  it('o apontado que não está na memória, ou que quem olha não lê, não conta — e não derruba o selo', () => {
    expect(count('ana', () => null)).toBe(0);
  });

  it('a referência lida sozinha continua sendo o id', () => {
    const byId = { collection: 'deadlines', when: 'responsibleId == "p1" and responsibleId.memberId == user.id' };
    const plan = badgeNavigationPlan(schema, byId);
    expect(countBadgeRecords(deadlines, byId, viewer('ana'), plan ? { plan, lookup } : null)).toBe(2);
  });

  it('sem atravessar referência não há plano: o selo conta como sempre contou', () => {
    expect(badgeNavigationPlan(schema, { collection: 'deadlines', when: 'status == "pending"' })).toBeNull();
    expect(badgeNavigationPlan(schema, { collection: 'deadlines', when: 'not contains(readBy, user.id)' })).toBeNull();
    expect(badgeNavigationPlan(schema, { collection: 'deadlines' })).toBeNull();
  });

  it('a referência múltipla não é navegada, como nas expressões de Ação', () => {
    expect(badgeNavigationPlan(schema, { collection: 'deadlines', when: 'reviewerIds.memberId == user.id' })).toBeNull();
  });

  it('o plano nomeia a coleção atravessada — é ela que o hook assina', () => {
    expect(badgeNavigationPlan(schema, badge)?.levels.flat().map((hop) => hop.targetCollection)).toEqual(['people']);
  });
});

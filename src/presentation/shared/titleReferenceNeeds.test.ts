import { describe, expect, it } from 'vitest';
import { optionTitleNeeds, titleReferenceNeeds } from './useEnsureReferencedRecords';
import type { EntityRecord, FieldDefinition, ScreenDefinition } from '../../domain/entities';

const field = (key: string, type: FieldDefinition['type'], extra: Partial<FieldDefinition> = {}): FieldDefinition =>
  ({ key, label: key, type, required: false, order: 0, origin: 'design', ...extra }) as FieldDefinition;

const screens = [
  { id: 'holders', titleFieldKey: 'name', fields: [field('name', 'text')] },
  { id: 'accounts', titleFieldKey: 'holder', fields: [field('holder', 'reference', { refEntity: 'holders' })] },
  { id: 'owners', titleFieldKey: 'member', fields: [field('member', 'reference', { refEntity: 'members' })] },
] as unknown as ScreenDefinition[];

/**
 * Issue #8: a carta aponta a conta, e a conta se chama pelo titular. Trazer só a conta deixava a carta
 * com "Sem título" — o nome está no SEGUNDO registro, que ninguém pedia.
 */
describe('titleReferenceNeeds — o segundo salto a trazer', () => {
  it('do apontado que se chama por referência, pede o registro de onde sai o nome', () => {
    expect(titleReferenceNeeds([
      { collection: 'accounts', record: { holder: 'h2' } },
      { collection: 'accounts', record: { holder: 'h1' } },
      { collection: 'holders', record: { name: 'Jane' } },
    ], screens)).toEqual([['holders', ['h1', 'h2']]]);
  });

  it('título comum, membro e tela desconhecida não pedem nada', () => {
    expect(titleReferenceNeeds([
      { collection: 'holders', record: { name: 'Jane' } },
      { collection: 'owners', record: { member: 'u1' } },
      { collection: 'unknown', record: { holder: 'h1' } },
    ], screens)).toEqual([]);
  });
});

const record = (collection: string, id: string, data: Record<string, unknown>): EntityRecord =>
  ({ id, collection, ...data }) as unknown as EntityRecord;

/**
 * Issue #70: a caixa criada por um workflow depois de a sessão abrir era achada pela busca do seletor,
 * mas a conta dela nunca tinha sido lida — e a opção saía "Sem título". O seletor pede, das opções que
 * oferece, o registro de onde sai o nome de cada uma.
 */
describe('optionTitleNeeds — o nome das opções de um seletor', () => {
  it('das opções conhecidas de uma tela que se chama por referência, pede os apontados', () => {
    const known = {
      accounts: [record('accounts', 'a1', { holder: 'h1' }), record('accounts', 'a2', { holder: 'h2' })],
      holders: [record('holders', 'h1', { name: 'Jane' })],
    };
    expect(optionTitleNeeds(known, screens, ['accounts'])).toEqual([['holders', ['h1', 'h2']]]);
  });

  it('seletor de tela com título comum, de membro ou sem opções conhecidas não pede nada', () => {
    const known = {
      holders: [record('holders', 'h1', { name: 'Jane' })],
      owners: [record('owners', 'o1', { member: 'u1' })],
    };
    expect(optionTitleNeeds(known, screens, ['holders', 'owners', 'members', 'accounts', 'unknown'])).toEqual([]);
  });

  it('a entidade apontada pela chave da tela acha as opções gravadas na coleção dela', () => {
    const renamed = [
      ...screens.filter((screen) => screen.id !== 'accounts'),
      { id: 'contas', dataCollection: 'accounts', titleFieldKey: 'holder', fields: [field('holder', 'reference', { refEntity: 'holders' })] },
    ] as unknown as ScreenDefinition[];
    const known = { accounts: [record('accounts', 'a1', { holder: 'h1' })] };
    expect(optionTitleNeeds(known, renamed, ['contas', 'contas'])).toEqual([['holders', ['h1']]]);
  });
});

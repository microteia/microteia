import { describe, expect, it } from 'vitest';
import {
  isRecordLocked,
  qualifyRecordLock,
  readRecordLock,
  recordLockAllowsClone,
  recordLockAllowsDelete,
  recordLockAllowsEntry,
  recordLockAllowsUpdate,
  recordLockIssue,
  recordLockMessage,
  recordLockUnlockedBy,
} from './recordLock';
import type { ReadRecordLock } from './recordLock';

const lockOf = (value: unknown): ReadRecordLock => {
  const lock = readRecordLock(value);
  if (!lock) throw new Error('sem trava');
  return lock;
};

const faturas = lockOf({ field: 'status', in: ['posted'], fields: ['nota'], delete: true, clone: false });

describe('trava por estado — leitura como a regra lê', () => {
  it('ausente é sem trava', () => {
    expect(readRecordLock(undefined)).toBeNull();
    expect(readRecordLock(null)).toBeNull();
  });

  it('o estado é o GRAVADO, e o ausente vale `null`', () => {
    expect(isRecordLocked(faturas, { status: 'posted' })).toBe(true);
    expect(isRecordLocked(faturas, { status: 'draft' })).toBe(false);
    expect(isRecordLocked(faturas, {})).toBe(false);
    expect(isRecordLocked(faturas, null)).toBe(false);
    expect(isRecordLocked(lockOf({ field: 'confirmado', in: [true] }), { confirmado: true })).toBe(true);
  });

  it('a declaração que a regra não avalia TRAVA tudo, inclusive a exclusão', () => {
    for (const broken of ['posted', { field: 1, in: ['x'] }, { field: 'status', in: 'posted' }, { field: 'status', in: [], delete: 'sim' }]) {
      const lock = lockOf(broken);
      expect(lock.malformed).toBe(true);
      expect(isRecordLocked(lock, { status: 'draft' })).toBe(true);
      expect(recordLockAllowsDelete(lock, { status: 'draft' })).toBe(false);
    }
  });

  it('o que só o servidor lê, malformado, vale como ausente — o servidor não recusa o que a regra aceita', () => {
    const lock = lockOf({ field: 'status', in: ['posted'], unlockedBy: 'wf', message: '', clone: 'não' });
    expect(lock.malformed).toBe(false);
    expect(lock.spec.unlockedBy).toBeUndefined();
    expect(recordLockMessage(lock, '@core/fallback')).toBe('@core/fallback');
    expect(recordLockAllowsClone(lock, { status: 'posted' })).toBe(true);
  });
});

describe('trava por estado — o que passa', () => {
  it('fora do estado, qualquer alteração — inclusive a que leva o registro para ele', () => {
    expect(recordLockAllowsUpdate(faturas, { status: 'draft' }, { changedKeys: ['valor', 'status'] })).toBe(true);
  });

  it('no estado, só campos liberados, de membro, carimbos e etiquetas', () => {
    const stored = { status: 'posted' };
    expect(recordLockAllowsUpdate(faturas, stored, { changedKeys: ['nota', 'updatedAt', 'tagIds'] })).toBe(true);
    expect(recordLockAllowsUpdate(faturas, stored, { changedKeys: ['lida'], memberWritableFields: ['lida'] })).toBe(true);
    expect(recordLockAllowsUpdate(faturas, stored, { changedKeys: ['nota', 'valor'] })).toBe(false);
    expect(recordLockAllowsUpdate(faturas, stored, { changedKeys: ['status'] })).toBe(false);
  });

  it('o carimbo de quem exclui só passa com a exclusão livre', () => {
    const stamp = { changedKeys: ['deletedBy', 'deletedByName'] };
    expect(recordLockAllowsUpdate(faturas, { status: 'posted' }, stamp)).toBe(false);
    expect(recordLockAllowsUpdate(lockOf({ field: 'status', in: ['posted'] }), { status: 'posted' }, stamp)).toBe(true);
  });

  it('excluir e clonar só somem no registro travado que os declara', () => {
    expect(recordLockAllowsDelete(faturas, { status: 'posted' })).toBe(false);
    expect(recordLockAllowsDelete(faturas, { status: 'draft' })).toBe(true);
    expect(recordLockAllowsClone(faturas, { status: 'posted' })).toBe(false);
    expect(recordLockAllowsClone(faturas, { status: 'draft' })).toBe(true);
    expect(recordLockAllowsDelete(lockOf({ field: 'status', in: ['posted'] }), { status: 'posted' })).toBe(true);
  });
});

describe('trava por estado — a saída declarada', () => {
  const lock = lockOf({ field: 'status', in: ['posted'], unlockedBy: ['com.acme/wf-reopen', 'wf-escritorio'] });

  it('a automação de pacote casa pela origem qualificada; a do escritório, pelo id', () => {
    expect(recordLockUnlockedBy(lock, { workflowId: 'x', pluginId: 'com.acme', templateId: 'wf-reopen' })).toBe(true);
    expect(recordLockUnlockedBy(lock, { workflowId: 'x', pluginId: 'com.other', templateId: 'wf-reopen' })).toBe(false);
    expect(recordLockUnlockedBy(lock, { workflowId: 'wf-escritorio' })).toBe(true);
    expect(recordLockUnlockedBy(lock, { workflowId: 'wf-reopen' })).toBe(false);
  });

  it('quem não é automação nunca passa', () => {
    expect(recordLockUnlockedBy(lock, null)).toBe(false);
    expect(recordLockUnlockedBy(lock, { workflowId: '' })).toBe(false);
  });

  it('a instalação qualifica o templateId pela extensão, e deixa a referência a outra como está', () => {
    expect(qualifyRecordLock({ field: 'status', in: ['posted'], unlockedBy: ['wf-reopen', 'com.x/wf'] }, 'com.acme'))
      .toEqual({ field: 'status', in: ['posted'], unlockedBy: ['com.acme/wf-reopen', 'com.x/wf'] });
    expect(qualifyRecordLock({ field: 'status', in: ['posted'], enteredBy: ['wf-post'] }, 'com.acme'))
      .toEqual({ field: 'status', in: ['posted'], enteredBy: ['com.acme/wf-post'] });
    expect(qualifyRecordLock({ field: 'status', in: ['posted'] }, 'com.acme')).toEqual({ field: 'status', in: ['posted'] });
  });
});

describe('trava por estado — a entrada declarada (`enteredBy`)', () => {
  const lock = lockOf({ field: 'status', in: ['posted'], enteredBy: ['com.acme/wf-post'] });
  const poster = { workflowId: 'x', pluginId: 'com.acme', templateId: 'wf-post' };

  it('sem `enteredBy`, qualquer gravação permitida lança', () => {
    expect(recordLockAllowsEntry(faturas, null, { status: 'posted' }, null)).toBe(true);
  });

  it('criar já travado, ou levar até lá, é só da automação nomeada', () => {
    expect(recordLockAllowsEntry(lock, null, { status: 'posted' }, null)).toBe(false);
    expect(recordLockAllowsEntry(lock, { status: 'draft' }, { status: 'posted' }, { workflowId: 'outra' })).toBe(false);
    expect(recordLockAllowsEntry(lock, null, { status: 'posted' }, poster)).toBe(true);
    expect(recordLockAllowsEntry(lock, { status: 'draft' }, { status: 'posted' }, poster)).toBe(true);
  });

  it('fora do estado travado, e no registro que já estava nele, a entrada não pergunta nada', () => {
    expect(recordLockAllowsEntry(lock, null, { status: 'draft' }, null)).toBe(true);
    expect(recordLockAllowsEntry(lock, { status: 'posted' }, { status: 'posted', nota: 'x' }, null)).toBe(true);
  });

  it('declarada sem forma de lista, restringe sem nomear ninguém — como a regra, que só vê que não é nula', () => {
    const broken = lockOf({ field: 'status', in: ['posted'], enteredBy: 'wf-post' });
    expect(broken.spec.enteredBy).toEqual([]);
    expect(recordLockAllowsEntry(broken, null, { status: 'posted' }, poster)).toBe(false);
    expect(recordLockAllowsEntry(broken, null, { status: 'draft' }, null)).toBe(true);
  });
});

describe('trava por estado — a forma que o `check` cobra', () => {
  it('aceita a declaração completa', () => {
    expect(recordLockIssue({
      field: 'status', in: ['posted', 1, true], fields: ['nota'], delete: true, clone: false, unlockedBy: ['wf'], message: '@a/b',
    })).toBeNull();
  });

  it('nomeia o primeiro defeito', () => {
    expect(recordLockIssue('x')).toBe('shape');
    expect(recordLockIssue({ in: ['x'] })).toBe('field');
    expect(recordLockIssue({ field: 'status', in: [] })).toBe('in');
    expect(recordLockIssue({ field: 'status', in: [{}] })).toBe('in');
    expect(recordLockIssue({ field: 'status', in: ['x'], fields: 'nota' })).toBe('fields');
    expect(recordLockIssue({ field: 'status', in: ['x'], delete: 1 })).toBe('delete');
    expect(recordLockIssue({ field: 'status', in: ['x'], clone: 'no' })).toBe('clone');
    expect(recordLockIssue({ field: 'status', in: ['x'], unlockedBy: [''] })).toBe('unlocked-by');
    expect(recordLockIssue({ field: 'status', in: ['x'], enteredBy: [] })).toBe('entered-by');
    expect(recordLockIssue({ field: 'status', in: ['x'], enteredBy: ['wf', 1] })).toBe('entered-by');
    expect(recordLockIssue({ field: 'status', in: ['x'], message: '' })).toBe('message');
  });
});

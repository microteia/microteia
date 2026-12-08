import { describe, expect, it } from 'vitest';
import { EMPTY_RECORD_LOCK_FORM, fromRecordLockForm, recordLockFormIssue, toRecordLockForm } from './screenRecordLockForm';

describe('aba "Trava por estado" — ida e volta', () => {
  it('a declaração gravada volta igual pela aba', () => {
    const stored = {
      field: 'status', in: ['posted'], fields: ['nota'], delete: true, clone: false,
      unlockedBy: ['com.acme/wf-reverse'], enteredBy: ['wf-post'], message: 'Lançada',
    };
    expect(fromRecordLockForm(toRecordLockForm(stored), 'text')).toEqual(stored);
  });

  it('os estados viram o tipo do campo: sim/não e número', () => {
    expect(fromRecordLockForm({ ...toRecordLockForm({ field: 'ok', in: [true] }) }, 'boolean')).toEqual({ field: 'ok', in: [true] });
    expect(toRecordLockForm({ field: 'fase', in: [3] }).values).toEqual(['3']);
    expect(fromRecordLockForm(toRecordLockForm({ field: 'fase', in: [3] }), 'number')).toEqual({ field: 'fase', in: [3] });
  });

  it('`enteredBy` vazio, mas declarado, continua declarado — como a regra o lê', () => {
    expect(toRecordLockForm({ field: 'status', in: ['x'], enteredBy: [] }).restrictsEntry).toBe(true);
  });

  it('seguir o pai grava só `fromParent`, `fields` e `message` — nenhuma chave do estado próprio', () => {
    const stored = { fromParent: true, fields: ['nota'], message: 'Fatura lançada' };
    const form = toRecordLockForm(stored);
    expect(form.fromParent).toBe(true);
    expect(fromRecordLockForm(form, 'text')).toEqual(stored);
    expect(fromRecordLockForm({ ...form, field: 'status', values: ['x'], locksDelete: true, unlockedBy: ['wf'] }, 'text'))
      .toEqual(stored);
    expect(fromRecordLockForm(toRecordLockForm({ fromParent: true }), 'text')).toEqual({ fromParent: true });
  });

  it('desligada é `null`, que apaga a chave', () => {
    expect(fromRecordLockForm(EMPTY_RECORD_LOCK_FORM, 'text')).toBeNull();
    expect(toRecordLockForm(null)).toEqual(EMPTY_RECORD_LOCK_FORM);
  });
});

describe('aba "Trava por estado" — o que impede gravar', () => {
  const on = { ...EMPTY_RECORD_LOCK_FORM, enabled: true };

  it('campo, estados, número e entrada sem automação', () => {
    expect(recordLockFormIssue(on, 'text', false)).toBe('field');
    expect(recordLockFormIssue({ ...on, field: 'status' }, 'text', false)).toBe('values');
    expect(recordLockFormIssue({ ...on, field: 'status', values: ['posted', ' '] }, 'text', false)).toBe('values');
    expect(recordLockFormIssue({ ...on, field: 'fase', values: ['três'] }, 'number', false)).toBe('number');
    expect(recordLockFormIssue({ ...on, field: 'status', values: ['posted'], restrictsEntry: true }, 'text', false)).toBe('entered-by');
    expect(recordLockFormIssue({ ...on, field: 'status', values: ['posted'] }, 'text', false)).toBeNull();
    expect(recordLockFormIssue(EMPTY_RECORD_LOCK_FORM, 'text', false)).toBeNull();
  });

  it('seguir o pai só exige que a tela tenha pai — campo e estados não se pedem', () => {
    const parent = { ...on, fromParent: true };
    expect(recordLockFormIssue(parent, 'text', false)).toBe('parent');
    expect(recordLockFormIssue(parent, 'text', true)).toBeNull();
  });
});

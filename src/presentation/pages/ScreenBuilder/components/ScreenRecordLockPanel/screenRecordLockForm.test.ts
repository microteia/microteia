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

  it('desligada é `null`, que apaga a chave', () => {
    expect(fromRecordLockForm(EMPTY_RECORD_LOCK_FORM, 'text')).toBeNull();
    expect(toRecordLockForm(null)).toEqual(EMPTY_RECORD_LOCK_FORM);
  });
});

describe('aba "Trava por estado" — o que impede gravar', () => {
  const on = { ...EMPTY_RECORD_LOCK_FORM, enabled: true };

  it('campo, estados, número e entrada sem automação', () => {
    expect(recordLockFormIssue(on, 'text')).toBe('field');
    expect(recordLockFormIssue({ ...on, field: 'status' }, 'text')).toBe('values');
    expect(recordLockFormIssue({ ...on, field: 'status', values: ['posted', ' '] }, 'text')).toBe('values');
    expect(recordLockFormIssue({ ...on, field: 'fase', values: ['três'] }, 'number')).toBe('number');
    expect(recordLockFormIssue({ ...on, field: 'status', values: ['posted'], restrictsEntry: true }, 'text')).toBe('entered-by');
    expect(recordLockFormIssue({ ...on, field: 'status', values: ['posted'] }, 'text')).toBeNull();
    expect(recordLockFormIssue(EMPTY_RECORD_LOCK_FORM, 'text')).toBeNull();
  });
});

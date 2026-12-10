import { describe, expect, it } from 'vitest';
import type { MarketplacePlugin } from '../../entities/MarketplacePlugin';
import {
  RECORD_LOCK_ENTERED_BY_SINCE_KERNEL,
  RECORD_LOCK_FROM_PARENT_SINCE_KERNEL,
  RECORD_LOCK_SINCE_KERNEL,
  RECORD_LOCK_STATUS_SINCE_KERNEL,
} from '../../schema/recordLock';
import { packageRecordLockIssues } from './pluginRecordLock';
import { packageIssues } from './pluginReferences';

const pkg = (lock: unknown, kernel = `^${RECORD_LOCK_SINCE_KERNEL}`, extra: Record<string, unknown> = {}): MarketplacePlugin => ({
  summary: 'x',
  manifest: { id: 'com.acme.billing', version: '1.0.0', kernel, name: 'Billing', contributes: [] },
  workflows: [{ templateId: 'wf-reopen' }] as unknown as MarketplacePlugin['workflows'],
  screens: [{
    key: 'invoices',
    titleSingular: 'Invoice',
    titlePlural: 'Invoices',
    icon: 'receipt',
    titleFieldKey: 'number',
    fields: [
      { key: 'number', label: 'number', type: 'text', required: true, order: 0 },
      { key: 'status', label: 'status', type: 'text', required: false, order: 1 },
      { key: 'note', label: 'note', type: 'text', required: false, order: 2 },
    ],
    ...extra,
    ...(lock === undefined ? {} : { lock: lock as { field: string; in: string[] } }),
  }],
});

describe('lock no pacote (#124)', () => {
  it('a trava certa, com o kernel que a entende, passa; sem trava, o kernel não importa', () => {
    expect(packageRecordLockIssues(pkg({ field: 'status', in: ['posted'], fields: ['note'], unlockedBy: ['wf-reopen', 'com.other/wf'] }))).toEqual([]);
    expect(packageRecordLockIssues(pkg(undefined, '^2.0.0'))).toEqual([]);
  });

  it('o kernel anterior é recusa: ele ignoraria a trava', () => {
    expect(packageIssues(pkg({ field: 'status', in: ['posted'] }, '^2.100.0'))).toContainEqual({
      message: '@core.marketplace/issue.record-lock.kernel',
      messageParams: { screen: 'invoices', minimum: RECORD_LOCK_SINCE_KERNEL },
    });
  });

  it('recusa a forma que a regra trataria como trava total', () => {
    expect(packageRecordLockIssues(pkg({ field: 'status', in: 'posted' }))).toEqual([
      { message: '@core.marketplace/issue.record-lock.in', messageParams: { screen: 'invoices' } },
    ]);
    expect(packageRecordLockIssues(pkg({ field: 'status', in: ['posted'], clone: 'no' }))).toEqual([
      { message: '@core.marketplace/issue.record-lock.boolean', messageParams: { screen: 'invoices', property: 'clone' } },
    ]);
  });

  it('recusa o campo que a tela não declara e a automação que o pacote não traz', () => {
    expect(packageRecordLockIssues(pkg({ field: 'state', in: ['posted'], fields: ['memo'], unlockedBy: ['wf-reverse'] }))).toEqual([
      { message: '@core.marketplace/issue.record-lock.unknown-field', messageParams: { screen: 'invoices', field: 'state' } },
      { message: '@core.marketplace/issue.record-lock.unknown-field', messageParams: { screen: 'invoices', field: 'memo' } },
      { message: '@core.marketplace/issue.record-lock.unknown-workflow', messageParams: { screen: 'invoices', workflow: 'wf-reverse', property: 'unlockedBy' } },
    ]);
  });

  it('enteredBy: a automação que o pacote não traz, a forma e o kernel que a cobra', () => {
    expect(packageRecordLockIssues(pkg({ field: 'status', in: ['posted'], enteredBy: ['wf-post'] }, `^${RECORD_LOCK_ENTERED_BY_SINCE_KERNEL}`))).toEqual([
      { message: '@core.marketplace/issue.record-lock.unknown-workflow', messageParams: { screen: 'invoices', workflow: 'wf-post', property: 'enteredBy' } },
    ]);
    expect(packageRecordLockIssues(pkg({ field: 'status', in: ['posted'], enteredBy: [] }, `^${RECORD_LOCK_ENTERED_BY_SINCE_KERNEL}`))).toEqual([
      { message: '@core.marketplace/issue.record-lock.entered-by', messageParams: { screen: 'invoices' } },
    ]);
    expect(packageRecordLockIssues(pkg({ field: 'status', in: ['posted'], enteredBy: ['wf-reopen'] }))).toEqual([{
      message: '@core.marketplace/issue.record-lock.entered-by-kernel',
      messageParams: { screen: 'invoices', minimum: RECORD_LOCK_ENTERED_BY_SINCE_KERNEL },
    }]);
    expect(packageRecordLockIssues(pkg({ field: 'status', in: ['posted'], enteredBy: ['wf-reopen'] }, `^${RECORD_LOCK_ENTERED_BY_SINCE_KERNEL}`))).toEqual([]);
  });

  it('numa tela sobre outra coleção, o campo não é conferido: a coleção tem campos que o pacote não lista', () => {
    expect(packageRecordLockIssues(pkg({ field: 'state', in: ['posted'] }, undefined, { dataCollection: 'ledger' }))).toEqual([]);
  });
});

describe('lock que segue o pai (`fromParent`) no pacote (#124)', () => {
  const withLines = (
    lineLock: unknown,
    invoiceLock: unknown = { field: 'status', in: ['posted'] },
    kernel = `^${RECORD_LOCK_FROM_PARENT_SINCE_KERNEL}`,
    line: Record<string, unknown> = { parentEntity: 'invoices', parentFieldKey: 'invoiceId' },
  ): MarketplacePlugin => {
    const base = pkg(invoiceLock, kernel);
    return {
      ...base,
      screens: [...(base.screens ?? []), {
        key: 'lines',
        titleSingular: 'Line',
        titlePlural: 'Lines',
        icon: 'list',
        titleFieldKey: 'description',
        fields: [
          { key: 'invoiceId', label: 'invoiceId', type: 'text', required: true, order: 0 },
          { key: 'description', label: 'description', type: 'text', required: false, order: 1 },
          { key: 'memo', label: 'memo', type: 'text', required: false, order: 2 },
        ],
        ...line,
        lock: lineLock,
      }] as MarketplacePlugin['screens'],
    };
  };

  it('a linha que segue a fatura travada por estado passa', () => {
    expect(packageRecordLockIssues(withLines({ fromParent: true, fields: ['memo'], message: '@com.acme.billing/posted' }))).toEqual([]);
  });

  it('recusa a mistura com as chaves do estado próprio', () => {
    expect(packageRecordLockIssues(withLines({ fromParent: true, field: 'status', in: ['x'] }))).toEqual([
      { message: '@core.marketplace/issue.record-lock.from-parent', messageParams: { screen: 'lines' } },
    ]);
  });

  it('recusa a tela sem pai, o pai sem trava por estado e o campo que a tela não declara', () => {
    expect(packageRecordLockIssues(withLines({ fromParent: true }, undefined, undefined, {}))).toEqual([
      { message: '@core.marketplace/issue.record-lock.from-parent-no-parent', messageParams: { screen: 'lines' } },
    ]);
    expect(packageRecordLockIssues(withLines({ fromParent: true }, null))).toEqual([
      { message: '@core.marketplace/issue.record-lock.from-parent-unlocked-parent', messageParams: { screen: 'lines', parent: 'invoices' } },
    ]);
    expect(packageRecordLockIssues(withLines({ fromParent: true, fields: ['amount'] }))).toEqual([
      { message: '@core.marketplace/issue.record-lock.unknown-field', messageParams: { screen: 'lines', field: 'amount' } },
    ]);
  });

  it('o pai de fora do pacote é conferido por quem instala', () => {
    expect(packageRecordLockIssues(withLines({ fromParent: true }, undefined, undefined, { parentEntity: 'orders', parentFieldKey: 'orderId' })))
      .toEqual([]);
  });

  it('o kernel anterior é recusa: ele leria a declaração como malformada e travaria a tela inteira', () => {
    expect(packageRecordLockIssues(withLines({ fromParent: true }, undefined, `^${RECORD_LOCK_ENTERED_BY_SINCE_KERNEL}`))).toEqual([
      { message: '@core.marketplace/issue.record-lock.from-parent-kernel', messageParams: { screen: 'lines', minimum: RECORD_LOCK_FROM_PARENT_SINCE_KERNEL } },
    ]);
  });
});

describe('`lock` nas expressões das ações do pacote (#130)', () => {
  const withAction = (action: Record<string, unknown>, kernel: string): MarketplacePlugin => ({
    ...pkg(undefined, kernel),
    actions: [{ templateId: 'act-reverse', key: 'reverse', title: 'Reverse', icon: 'apps', workflowId: 'wf-reopen', enabled: true, danger: false, order: 0, ...action }] as unknown as MarketplacePlugin['actions'],
  });
  const issue = { message: '@core.marketplace/issue.record-lock.status-kernel', messageParams: { action: 'act-reverse', minimum: RECORD_LOCK_STATUS_SINCE_KERNEL } };

  it('a ação que lê `lock` exige o kernel que o põe no escopo — em qualquer das expressões', () => {
    expect(packageRecordLockIssues(withAction({ hiddenWhen: '!lock.locked' }, '^2.166.0'))).toEqual([issue]);
    expect(packageRecordLockIssues(withAction({ disabledWhen: 'lock.by == "window"' }, '^2.166.0'))).toEqual([issue]);
    expect(packageRecordLockIssues(withAction({ parameterDefaults: { reason: 'lock.by' } }, '^2.166.0'))).toEqual([issue]);
  });

  it('com o kernel certo passa; e quem só lê `record.lock` ou outro campo não é cobrado', () => {
    expect(packageRecordLockIssues(withAction({ hiddenWhen: 'lock.locked' }, `^${RECORD_LOCK_STATUS_SINCE_KERNEL}`))).toEqual([]);
    expect(packageRecordLockIssues(withAction({ hiddenWhen: 'record.lock == "x" or locked' }, '^2.166.0'))).toEqual([]);
  });
});

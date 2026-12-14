// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { MailboxView } from '../../../../domain/schema/mailbox';

vi.mock('../../../shared/i18n/useT', () => ({ useT: () => (key: string) => key }));

const { useMailboxActivityViewModel } = await import('./MailboxActivity.viewmodel');

describe('E-mails da caixa (#145)', () => {
  it('abre em "Recebidos"; a verificação só existe na caixa lida por IMAP', () => {
    const imap = renderHook(() => useMailboxActivityViewModel({ id: 'a', name: 'A', source: 'imap' } as MailboxView));
    expect(imap.result.current.active).toBe('received');
    expect(imap.result.current.tabs.map((tab) => tab.key)).toEqual(['received', 'check']);

    const forward = renderHook(() => useMailboxActivityViewModel({ id: 'b', name: 'B', source: 'forward' } as MailboxView));
    expect(forward.result.current.tabs.map((tab) => tab.key)).toEqual(['received']);
  });
});

// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { IAssistantRepository } from '../../../domain/repositories/IAssistantRepository';
import { useAssistantSkills } from './useAssistantSkills';

describe('useAssistantSkills', () => {
  afterEach(() => { vi.useRealTimers(); });

  it('uma busca serve por um minuto; a que falhou não fica guardada; a de um escritório não aparece no outro', async () => {
    vi.useFakeTimers();
    const listSkills = vi.fn(async (tenantId: string) => [{ command: `de-${tenantId}`, description: '' }]);
    const repository = { listSkills } as unknown as IAssistantRepository;
    const { result, rerender } = renderHook(({ tenant }) => useAssistantSkills(repository, tenant), { initialProps: { tenant: 't1' } });

    listSkills.mockRejectedValueOnce(new Error('caiu'));
    await expect(result.current.load()).rejects.toThrow('caiu');
    await act(async () => { await Promise.all([result.current.load(), result.current.load()]); });
    expect(listSkills).toHaveBeenCalledTimes(2);
    expect(result.current.skills).toEqual([{ command: 'de-t1', description: '' }]);

    rerender({ tenant: 't2' });
    expect(result.current.skills).toEqual([]);
    await act(async () => { await result.current.load(); });
    vi.advanceTimersByTime(60_000);
    await act(async () => { await result.current.load(); });
    expect(listSkills).toHaveBeenCalledTimes(4);
  });
});

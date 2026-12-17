import { describe, expect, it } from 'vitest';
import { assistantStopPatch } from './assistantStop';

describe('assistantStopPatch (#161)', () => {
  it('pede à execução em andamento que pare', () => {
    expect(assistantStopPatch({ status: 'running', leaseUntil: 101 }, 100)).toEqual({ stopRequested: true });
  });

  it('solta a conversa de uma execução que morreu: ninguém escutaria o pedido', () => {
    expect(assistantStopPatch({ status: 'running', leaseUntil: 100 }, 100)).toEqual({ status: 'idle', leaseUntil: null });
    expect(assistantStopPatch({ status: 'running', leaseUntil: null }, 100)).toEqual({ status: 'idle', leaseUntil: null });
  });

  it('sem nada em andamento não deixa o pedido esperando a próxima pergunta', () => {
    expect(assistantStopPatch({ status: 'idle', leaseUntil: null }, 100)).toBeNull();
    expect(assistantStopPatch({ status: 'awaiting-approval', leaseUntil: null }, 100)).toBeNull();
  });
});

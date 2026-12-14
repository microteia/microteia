/** O tom de uma linha de e-mail na tela das caixas: como foi, de relance. */
export type MailRunTone = 'ok' | 'bad' | 'warn' | 'muted';

const STATUS_KEYS: Record<string, string> = {
  RUNNING: 'executions.status.running',
  SUCCESS: 'executions.status.success',
  FAILED: 'executions.status.failed',
  PARTIAL: 'executions.status.partial',
  WAITING: 'executions.status.waiting',
  CANCELLED: 'executions.status.cancelled',
};

/**
 * A chave do status de uma execução de e-mail entregue. Nulo é a execução que não existe — descartada (a
 * extensão estava inativa) ou já fora do histórico —, e é dito assim, em vez de sumir.
 */
export const mailRunStatusKey = (status: string | null | undefined): string =>
  (status && STATUS_KEYS[status]) || 'mailbox.diagnosis.run.none';

export const mailRunTone = (status: string | null | undefined): MailRunTone =>
  status === 'SUCCESS' ? 'ok' : status === 'FAILED' || status === 'PARTIAL' ? 'bad' : 'muted';

import { EVENT_TRIGGER_CPU } from './eventCpu';

/**
 * O gatilho reentregue quando falha (#109). O Firebase reentrega o MESMO evento — mesmo `event.id`,
 * mesmos dados de antes e depois —, então a falha deixa de apagar o efeito, desde que repetir não o
 * duplique: quem cria documento usa `eventOutputId` com `createOnce`; quem mantém estado derivado grava a
 * diferença.
 */
export const RETRIED_EVENT_OPTIONS = {
  region: 'southamerica-east1',
  retry: true,
  ...EVENT_TRIGGER_CPU,
} as const;

/** Passado este teto, a entrega é descartada: uma falha que se repete sempre igual não vira reentrega sem fim. */
export const RETRIED_EVENT_MAX_AGE_MS = 15 * 60_000;

/**
 * O id do documento que um gatilho cria para um evento. O `source` separa dois gatilhos que reagem à
 * mesma gravação e escrevem na mesma coleção.
 */
export const eventOutputId = (source: string, eventId: string): string => `${source}-${eventId}`;

/** A falha registrada quando a entrega é descartada por idade — o texto técnico que a linha de erro da auditoria mostra. */
export const RETRY_WINDOW_EXPIRED = 'delivery dropped after the retry window';

export interface RetriedEventOptions {
  now?: () => number;
  /** Chamado quando a entrega é descartada por idade: o efeito desse evento não vai acontecer. */
  onGiveUp?: () => Promise<void>;
}

/**
 * Entrega mais velha que isto pode ter chegado DEPOIS de uma gravação mais nova do mesmo documento — a
 * reentrega vem com espera crescente. Quem mantém estado a partir da foto do evento relê o documento
 * atual nesse caso, em vez de gravar a foto velha por cima da nova.
 */
export const LATE_DELIVERY_MS = 30_000;

export const isLateDelivery = (eventTime: string, now: () => number = Date.now): boolean =>
  now() - new Date(eventTime).getTime() > LATE_DELIVERY_MS;

/** A entrega passou do teto: a falha dela é registrada e engolida, sem pedir outra reentrega. */
export const isTooOldToRetry = (eventTime: string, now: () => number = Date.now): boolean =>
  now() - new Date(eventTime).getTime() > RETRIED_EVENT_MAX_AGE_MS;

/** Roda o efeito e RELANÇA a falha, que é o que pede a reentrega. */
export const runRetriedEvent = async (
  label: string,
  scope: string,
  eventTime: string,
  run: () => Promise<unknown>,
  { now = Date.now, onGiveUp }: RetriedEventOptions = {},
): Promise<void> => {
  if (isTooOldToRetry(eventTime, now)) {
    console.warn(`[${label}] Evento de ${eventTime} descartado em ${scope}: passou do teto de reentrega.`);
    await onGiveUp?.();
    return;
  }
  try {
    await run();
  } catch (error) {
    console.error(`[${label}] Falha em ${scope}; o evento será reentregue:`, error);
    throw error;
  }
};

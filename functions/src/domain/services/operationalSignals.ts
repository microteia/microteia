/**
 * Sinais operacionais do kernel (#137) — o que o backend de uma instalação diz quando algo que o
 * operador precisa saber aconteceu sem ninguém olhar a tela.
 *
 * Por que um catálogo, e não uma frase no log: o alerta da instalação é um FILTRO do Cloud Logging, e um
 * filtro sobre texto livre deixa de casar na primeira revisão da frase — em silêncio, que é exatamente o
 * defeito que o alerta existe para evitar. O id é o contrato: estável, sem idioma, e lido pelo `pack`
 * (`parseOperationalSignals`) para viajar no manifesto, de onde o Console tira o que vigiar sem conhecer
 * nome nenhum de cor.
 *
 * Retirar ou renomear um id quebra o alerta de quem já o configurou: acrescente, não troque.
 */
export const OPERATIONAL_SIGNALS = ['workflow.clock.given-up', 'workflow.clock.round-failed'] as const;

export type OperationalSignal = (typeof OPERATIONAL_SIGNALS)[number];

/**
 * As functions agendadas cuja FALTA de sucesso é o sinal (#137, fase 4). Um tique que morre antes de
 * qualquer rodada — memória, tempo, erro ao carregar o módulo, o agendador parado — não chega a emitir
 * sinal nenhum; o que se vê é o silêncio. O alerta da instalação vigia se houve ao menos uma resposta
 * 2xx do serviço no Cloud Run dentro de `withinMinutes`, sem uma linha de código a mais no caminho do tique.
 *
 * `withinMinutes` cobre várias execuções de propósito: uma falha isolada é coberta pela nova tentativa
 * da ocorrência, e só o silêncio prolongado é notícia. Os limites do Cloud Monitoring (1 min a 25 h)
 * e a folga sobre o período de cada uma são cobrados em `operationalSignals.test.ts`.
 */
export const OPERATIONAL_HEARTBEATS = [
  { function: 'runWorkflowClock', withinMinutes: 30 },
] as const;

/** O campo do `jsonPayload` que o filtro do alerta lê. Mudá-lo é mudar o contrato de todos os sinais. */
export const OPERATIONAL_SIGNAL_FIELD = 'microteiaSignal';

type SignalField = string | number | boolean | null;

/**
 * A entrada como UMA linha JSON. O Cloud Run transforma a linha JSON de stdout/stderr em `jsonPayload`,
 * lê `severity` como a severidade da entrada e `message` como o resumo — sem dependência de logger
 * nenhum, e pelo mesmo `logger.error(string)` que o domínio já recebe. Quebra de linha dividiria a
 * entrada em várias e o JSON deixaria de ser lido; o `JSON.stringify` não as emite.
 *
 * Os campos vêm ANTES do id e da severidade de propósito: nenhum campo do chamador sobrescreve o contrato.
 */
export const operationalSignalLine = (
  signal: OperationalSignal,
  message: string,
  fields: Readonly<Record<string, SignalField>> = {},
): string =>
  JSON.stringify({ ...fields, severity: 'ERROR', message, [OPERATIONAL_SIGNAL_FIELD]: signal });

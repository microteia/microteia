import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { OPERATIONAL_HEARTBEATS, OPERATIONAL_SIGNAL_FIELD, operationalSignalLine } from './operationalSignals';
import { WORKFLOW_CLOCK_TICK_MINUTES } from '../schema/workflowClock';

/** A janela vira o alinhamento da condição, e o Cloud Monitoring o aceita de 1 min a 25 h num alerta. */
const WINDOW_MIN_MINUTES = 1;
const WINDOW_MAX_MINUTES = 25 * 60;

describe('sinais operacionais (#137)', () => {
  it('a linha é UM JSON, e o campo do chamador não sobrescreve o contrato', () => {
    const line = operationalSignalLine('workflow.clock.given-up', 'msg', { severity: 'INFO', tenantId: 't1' });
    expect(line).not.toContain('\n');
    expect(JSON.parse(line)).toEqual({
      tenantId: 't1',
      severity: 'ERROR',
      message: 'msg',
      [OPERATIONAL_SIGNAL_FIELD]: 'workflow.clock.given-up',
    });
  });
});

describe('batimentos (#137, fase 4)', () => {
  const index = readFileSync(join(__dirname, '../../index.ts'), 'utf8');

  it('toda function vigiada é exportada pelo pacote', () => {
    for (const heartbeat of OPERATIONAL_HEARTBEATS) {
      expect(index, heartbeat.function).toMatch(new RegExp(`\\b${heartbeat.function}\\b`));
    }
  });

  it('a janela cabe no Cloud Monitoring', () => {
    for (const heartbeat of OPERATIONAL_HEARTBEATS) {
      expect(heartbeat.withinMinutes, heartbeat.function).toBeGreaterThanOrEqual(WINDOW_MIN_MINUTES);
      expect(heartbeat.withinMinutes, heartbeat.function).toBeLessThanOrEqual(WINDOW_MAX_MINUTES);
    }
  });

  // Uma janela do tamanho de um tique acusaria todo atraso do agendador; várias deixam a nova tentativa agir.
  it('o relógio tem folga de pelo menos três tiques', () => {
    const clock = OPERATIONAL_HEARTBEATS.find((heartbeat) => heartbeat.function === 'runWorkflowClock');
    expect(clock?.withinMinutes).toBeGreaterThanOrEqual(3 * WORKFLOW_CLOCK_TICK_MINUTES);
  });
});

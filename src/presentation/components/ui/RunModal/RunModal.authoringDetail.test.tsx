// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from 'styled-components';
import { baseDarkTheme } from '../../../../shared/styles/theme';
import type { WorkflowParameter } from '../../../../domain/entities/Workflow';

/**
 * Issue #64: o formulário que um botão de ação abre mostrava a chave técnica de cada parâmetro e a
 * troca Form/JSON a todo membro. As duas são do autor do fluxo — ficam na execução de teste.
 */
const resolveLabel = (value: string | null | undefined) => value ?? '';
vi.mock('../../../shared/i18n/useT', () => ({ useLabel: () => resolveLabel, useT: () => resolveLabel }));
vi.mock('../ParameterField', () => ({ ParameterField: () => null }));

const { RunModal } = await import('./RunModal.view');

const PARAMETERS: WorkflowParameter[] = [
  { key: 'internalDeadline', label: 'Internal deadline', type: 'String' } as WorkflowParameter,
];

const renderModal = (collectOnly: boolean) =>
  render(
    <ThemeProvider theme={baseDarkTheme}>
      <RunModal
        title="Forward"
        parameters={PARAMETERS}
        collectOnly={collectOnly}
        onClose={vi.fn()}
        onRun={vi.fn()}
      />
    </ThemeProvider>,
  );

describe('RunModal — detalhe de autoria (#64)', () => {
  it('aberto por um botão de ação, mostra só o rótulo: sem a chave e sem a troca Form/JSON', () => {
    renderModal(true);
    expect(screen.getByText('Internal deadline')).toBeTruthy();
    expect(screen.queryByText('internalDeadline')).toBeNull();
    expect(screen.queryByText('run.mode.json')).toBeNull();
  });

  it('na execução de teste do fluxo, a chave e o modo JSON continuam', () => {
    renderModal(false);
    expect(screen.getByText('internalDeadline')).toBeTruthy();
    expect(screen.getByText('run.mode.json')).toBeTruthy();
  });
});

import React, { Suspense } from 'react';
import { ErrorBoundary } from '../ErrorBoundary';
import { WidgetRenderer } from '../../ui/WidgetRenderer';
import { Spinner } from '../../ui/Spinner';
import { useT } from '../../../shared/i18n/useT';
import type { SurfaceSlotDescriptor } from '../../../shared/settings/useSettingsCatalog';
import { S } from './DockPanel.styles';

const logPanelFailure = (key: string) => (error: Error): void => {
  console.error(`[dock ${key}]`, error);
};

/**
 * Um painel do dock, escondido quando não é o da vez: ele continua montado para não perder a conversa em
 * andamento. O mesmo no computador (fixado à direita) e no celular (uma tela inteira).
 */
export const DockPanel: React.FC<{ panel: SurfaceSlotDescriptor; hidden: boolean }> = ({ panel, hidden }) => {
  const t = useT('core.ui');
  const Component = panel.component;
  return (
    <S.Panel $hidden={hidden}>
      <ErrorBoundary
        fallback={<S.Failure>{t('slot.render-failed', { title: panel.title })}</S.Failure>}
        onError={logPanelFailure(panel.key)}
      >
        {/* Painel de plugin interno chega por carga preguiçosa: o código só desce quando ele abre. */}
        <Suspense fallback={<S.Loading><Spinner size={20} /></S.Loading>}>
          {Component ? <Component /> : <WidgetRenderer spec={panel.spec} pluginId={panel.pluginId} />}
        </Suspense>
      </ErrorBoundary>
    </S.Panel>
  );
};

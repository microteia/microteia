import React, { useEffect } from 'react';
import styled, { css } from 'styled-components';
import { Button } from './Button';
import { RiCloseLine, RiFullscreenLine, RiFullscreenExitLine } from 'react-icons/ri';

import { useT } from '../../shared/i18n/useT';
import { phoneFullScreen, phoneOverlay } from '../../shared/phoneDialog';
import { useWorkspaceDevice } from '../../../stores/useWorkspaceDevice';

const Overlay = styled.div<{ $phone: boolean }>`
  position: fixed;
  inset: 0;
  background: ${({ theme }) => theme.colors.overlay};
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: ${({ theme }) => theme.spacing.md};
  backdrop-filter: blur(4px);
  animation: fadeIn 150ms ease;

  @keyframes fadeIn {
    from { opacity: 0; }
    to { opacity: 1; }
  }

  ${({ $phone }) => $phone && phoneOverlay}
`;

const SIZE_WIDTHS = {
  small: '420px',
  medium: '640px',
  large: '800px',
  xlarge: '1040px',
} as const;

/**
 * A altura do editor de várias abas. Fixa — e não `auto` — porque é a troca de aba que a mudaria: o
 * diálogo crescia e encolhia a cada clique, e a navegação saía de baixo do cursor.
 */
const FIXED_HEIGHT = 'min(780px, 90vh)';

const Container = styled.div<{ $size: keyof typeof SIZE_WIDTHS; $maximized?: boolean; $fixedHeight?: boolean; $phone: boolean }>`
  background: ${({ theme }) => theme.colors.surface};
  border: 1px solid ${({ theme }) => theme.colors.border};
  border-radius: ${({ $maximized, theme }) => ($maximized ? '0' : theme.borderRadius.lg)};
  width: ${({ $maximized }) => ($maximized ? '100vw' : '100%')};
  max-width: ${({ $maximized, $size }) => ($maximized ? '100vw' : SIZE_WIDTHS[$size])};
  height: ${({ $maximized, $fixedHeight }) => ($maximized ? '100vh' : $fixedHeight ? FIXED_HEIGHT : 'auto')};
  max-height: ${({ $maximized }) => ($maximized ? '100vh' : '90vh')};
  display: flex;
  flex-direction: column;
  animation: slideUp 200ms ease;
  box-shadow: 0 24px 64px ${({ theme }) => theme.colors.shadow};

  @keyframes slideUp {
    from { transform: translateY(16px); opacity: 0; }
    to { transform: translateY(0); opacity: 1; }
  }

  ${({ $phone }) => $phone && phoneFullScreen}
`;

const Header = styled.div<{ $phone: boolean }>`
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: ${({ theme }) => theme.spacing.xl};
  border-bottom: 1px solid ${({ theme }) => theme.colors.border};
  flex-shrink: 0;

  ${({ $phone }) => $phone && css`padding: ${({ theme }) => theme.spacing.md};`}
`;

const HeaderActions = styled.div`
  display: flex;
  align-items: center;
  gap: ${({ theme }) => theme.spacing.xs};
`;

const Content = styled.div<{ $phone: boolean }>`
  padding: ${({ theme }) => theme.spacing.xl};
  overflow-y: auto;
  flex: 1;

  ${({ $phone }) => $phone && css`padding: ${({ theme }) => theme.spacing.md};`}
`;

const Title = styled.h2`
  font-size: ${({ theme }) => theme.fontSizes.xl};
  font-weight: 600;
  color: ${({ theme }) => theme.colors.text};
`;

const CloseButton = styled(Button)`
  padding: 6px;
  border-radius: ${({ theme }) => theme.borderRadius.sm};
`;

interface ModalProps {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  size?: keyof typeof SIZE_WIDTHS;
  /** Botões do cabeçalho, antes do fechar — o "Salvar" no topo, no padrão das telas de edição. */
  actions?: React.ReactNode;
  /** Altura fixa, para diálogos com abas: trocar de aba não redimensiona o diálogo. */
  fixedHeight?: boolean;
  maximizable?: boolean;
  maximized?: boolean;
  onToggleMaximize?: () => void;
}

export const Modal: React.FC<ModalProps> = ({ 
  title, 
  onClose, 
  children, 
  size = 'small',
  actions,
  fixedHeight = false,
  maximizable = false,
  maximized = false,
  onToggleMaximize,
}) => {
  const t = useT('core.ui');
  const phone = useWorkspaceDevice() === 'phone';
  useEffect(() => {
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  return (
    <Overlay $phone={phone} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <Container $size={size} $maximized={maximized} $fixedHeight={fixedHeight} $phone={phone}>
        <Header $phone={phone}>
          <Title>{title}</Title>
          <HeaderActions>
            {actions}
            {maximizable && !phone && onToggleMaximize && (
              <CloseButton variant="ghost" onClick={onToggleMaximize} title={t(maximized ? 'modal.restore' : 'modal.maximize')}>
                {maximized ? <RiFullscreenExitLine size={20} /> : <RiFullscreenLine size={20} />}
              </CloseButton>
            )}
            <CloseButton variant="ghost" onClick={onClose} title={t('action.close')}>
              <RiCloseLine size={20} />
            </CloseButton>
          </HeaderActions>
        </Header>
        <Content $phone={phone}>
          {children}
        </Content>
      </Container>
    </Overlay>
  );
};

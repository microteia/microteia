import React from 'react';
import styled, { css } from 'styled-components';
import { RiAlertLine, RiInformationLine } from 'react-icons/ri';
import { Button } from './Button';
import { useT } from '../../shared/i18n/useT';
import { phoneOverlay, phoneSheet } from '../../shared/phoneDialog';
import { useWorkspaceDevice } from '../../../stores/useWorkspaceDevice';

type ConfirmVariant = 'danger' | 'default';

const Overlay = styled.div<{ $phone: boolean }>`
  position: fixed;
  inset: 0;
  background: ${({ theme }) => theme.colors.overlay};
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 2000;
  padding: ${({ theme }) => theme.spacing.md};
  backdrop-filter: blur(4px);
  animation: fadeIn 150ms ease;
  @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }

  ${({ $phone }) => $phone && css`
    ${phoneOverlay}
    align-items: flex-end;
  `}
`;

const Box = styled.div<{ $phone: boolean }>`
  background: ${({ theme }) => theme.colors.surface};
  border: 1px solid ${({ theme }) => theme.colors.border};
  border-radius: ${({ theme }) => theme.borderRadius.lg};
  padding: ${({ theme }) => theme.spacing.xl};
  width: 100%;
  max-width: 400px;
  box-shadow: 0 24px 64px ${({ theme }) => theme.colors.shadow};
  animation: slideUp 200ms ease;
  @keyframes slideUp {
    from { transform: translateY(12px); opacity: 0; }
    to   { transform: translateY(0); opacity: 1; }
  }

  ${({ $phone }) => $phone && css`
    padding: ${({ theme }) => theme.spacing.lg};
    ${phoneSheet}
  `}
`;

const IconRow = styled.div<{ $variant: ConfirmVariant }>`
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: ${({ $variant }) =>
    $variant === 'danger' ? 'rgba(239,68,68,0.12)' : 'rgba(108,99,255,0.12)'};
  color: ${({ $variant }) => $variant === 'danger' ? '#ef4444' : '#6c63ff'};
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: ${({ theme }) => theme.spacing.md};
`;

const Title = styled.h3`
  font-size: ${({ theme }) => theme.fontSizes.lg};
  font-weight: 600;
  color: ${({ theme }) => theme.colors.text};
  margin-bottom: ${({ theme }) => theme.spacing.sm};
`;

const Message = styled.p`
  font-size: ${({ theme }) => theme.fontSizes.sm};
  color: ${({ theme }) => theme.colors.textSecondary};
  line-height: 1.6;
  margin-bottom: ${({ theme }) => theme.spacing.md};
`;

const Input = styled.input`
  width: 100%;
  padding: 9px 12px;
  border: 1px solid ${({ theme }) => theme.colors.border};
  border-radius: ${({ theme }) => theme.borderRadius.md};
  background: ${({ theme }) => theme.colors.inputBackground};
  color: ${({ theme }) => theme.colors.text};
  font-size: ${({ theme }) => theme.fontSizes.sm};
  margin-bottom: ${({ theme }) => theme.spacing.xl};
  outline: none;
  &:focus { border-color: ${({ theme }) => theme.colors.primary}; }
`;

const Actions = styled.div<{ $phone: boolean }>`
  display: flex;
  gap: ${({ theme }) => theme.spacing.sm};
  justify-content: flex-end;

  ${({ $phone }) => $phone && css`
    & > button { flex: 1; min-height: 48px; }
  `}
`;

export interface ConfirmModalProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmVariant;
  loading?: boolean;
  inputValue?: string;
  inputPlaceholder?: string;
  onInputChange?: (value: string) => void;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  isOpen,
  title,
  message,
  confirmLabel,
  cancelLabel,
  variant = 'default',
  loading = false,
  inputValue,
  inputPlaceholder,
  onInputChange,
  onConfirm,
  onCancel,
}) => {
  const t = useT('core.ui');
  const phone = useWorkspaceDevice() === 'phone';
  if (!isOpen) return null;

  return (
    <Overlay $phone={phone} onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <Box $phone={phone}>
        <IconRow $variant={variant}>
          {variant === 'danger'
            ? <RiAlertLine size={24} />
            : <RiInformationLine size={24} />}
        </IconRow>
        <Title>{title}</Title>
        <Message>{message}</Message>
        {onInputChange !== undefined && (
          <Input
            value={inputValue ?? ''}
            onChange={(e) => onInputChange(e.target.value)}
            placeholder={inputPlaceholder}
            autoFocus
          />
        )}
        <Actions $phone={phone}>
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            {cancelLabel ?? t('action.cancel')}
          </Button>
          <Button
            variant={variant === 'danger' ? 'danger' : 'primary'}
            onClick={onConfirm}
            $isLoading={loading}
            disabled={loading}
          >
            {confirmLabel ?? t('action.confirm')}
          </Button>
        </Actions>
      </Box>
    </Overlay>
  );
};

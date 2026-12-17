import { styled } from 'styled-components';

/** The phone layout. Touch targets are 44px, and nothing has a fixed width. */
export const P = {
  Page: styled.div`
    display: flex;
    flex-direction: column;
    height: 100%;
  `,

  MonthNav: styled.div`
    display: flex;
    align-items: center;
    flex-shrink: 0;
    padding: 0 ${({ theme }) => theme.spacing.md} 0 0;
    background: ${({ theme }) => theme.colors.surface};
    border-bottom: 1px solid ${({ theme }) => theme.colors.border};
  `,

  NavButton: styled.button`
    width: 44px;
    height: 44px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    border: none;
    background: none;
    color: ${({ theme }) => theme.colors.text};
  `,

  MonthLabel: styled.h2`
    flex: 1;
    min-width: 0;
    margin: 0;
    text-align: center;
    font-size: ${({ theme }) => theme.fontSizes.md};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.text};

    &::first-letter { text-transform: uppercase; }
  `,

  TodayButton: styled.button`
    flex-shrink: 0;
    min-height: 44px;
    padding: 0 ${({ theme }) => theme.spacing.sm};
    border: none;
    background: none;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.primary};
  `,

  /** Positioned, so that the offset of today's day is measured from here. */
  Scroller: styled.div`
    position: relative;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: ${({ theme }) => theme.spacing.md};
  `,

  Stats: styled.div`
    display: flex;
    margin-bottom: ${({ theme }) => theme.spacing.md};
  `,

  Stat: styled.div`
    flex: 1;
    min-width: 0;
    text-align: center;
  `,

  StatValue: styled.div<{ $color?: string }>`
    font-size: ${({ theme }) => theme.fontSizes.xl};
    font-weight: 700;
    line-height: 1.2;
    color: ${({ $color, theme }) => $color || theme.colors.primary};
  `,

  StatLabel: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.xs};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Filter: styled.div`
    margin-bottom: ${({ theme }) => theme.spacing.md};
  `,

  Empty: styled.p`
    margin: 0;
    padding: ${({ theme }) => theme.spacing.xl} 0;
    text-align: center;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Day: styled.section`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.sm};
    padding-bottom: ${({ theme }) => theme.spacing.lg};
  `,

  DayHeader: styled.div<{ $isToday: boolean }>`
    display: flex;
    align-items: baseline;
    gap: ${({ theme }) => theme.spacing.xs};
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme, $isToday }) => ($isToday ? theme.colors.primary : theme.colors.textMuted)};
  `,

  DayNumber: styled.span`
    font-size: ${({ theme }) => theme.fontSizes.lg};
    font-weight: 700;
  `,

  TodayTag: styled.span`
    font-weight: 600;

    &::before { content: '· '; }
  `,

  Nothing: styled.p`
    margin: 0;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,

  Item: styled.div<{ $color: string; $done: boolean }>`
    display: flex;
    flex-direction: column;
    gap: ${({ theme }) => theme.spacing.xs};
    padding: ${({ theme }) => theme.spacing.md};
    background: ${({ theme }) => theme.colors.surface};
    border: 1px solid ${({ theme }) => theme.colors.border};
    border-left: 3px solid ${({ $color }) => $color};
    border-radius: ${({ theme }) => theme.borderRadius.md};
    opacity: ${({ $done }) => ($done ? 0.72 : 1)};
    overflow-wrap: break-word;
  `,

  Source: styled.div<{ $color: string }>`
    display: flex;
    align-items: center;
    gap: ${({ theme }) => theme.spacing.xs};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 600;
    color: ${({ $color }) => $color};
  `,

  ItemTitle: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.md};
    font-weight: 600;
    color: ${({ theme }) => theme.colors.text};
  `,

  Line: styled.div`
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textSecondary};
  `,

  Part: styled.span`
    & + &::before { content: ' · '; }
  `,

  Badges: styled.div`
    display: flex;
    flex-wrap: wrap;
    gap: ${({ theme }) => theme.spacing.xs};
  `,

  Badge: styled.span<{ $color: string }>`
    padding: 2px ${({ theme }) => theme.spacing.sm};
    border-radius: ${({ theme }) => theme.borderRadius.full};
    border: 1px solid ${({ $color }) => $color + '40'};
    background: ${({ $color }) => $color + '20'};
    color: ${({ $color }) => $color};
    font-size: ${({ theme }) => theme.fontSizes.xs};
    font-weight: 500;
  `,

  Description: styled.div`
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    font-size: ${({ theme }) => theme.fontSizes.sm};
    color: ${({ theme }) => theme.colors.textMuted};
  `,
};

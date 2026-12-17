import { WidgetSurface } from '@microteia/ui';
import { useWorkspaceDevice } from '@microteia/data';
import { useT } from '@microteia/i18n';
import { styled } from 'styled-components';

const Page = styled.div<{ $phone: boolean }>`
  padding: ${({ theme, $phone }) => ($phone ? theme.spacing.md : theme.spacing.xl)};
  height: 100%;
  overflow-y: auto;
`;

export default function DashboardView() {
  const t = useT('com.microteia.dashboard');
  const onPhone = useWorkspaceDevice() === 'phone';

  return (
    <Page $phone={onPhone}>
      <WidgetSurface surface="dashboard" emptyMessage={t('view.empty')} />
    </Page>
  );
}

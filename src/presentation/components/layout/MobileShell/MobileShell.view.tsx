import React from 'react';
import {
  RiArrowLeftLine,
  RiCheckboxCircleLine,
  RiHome5Line,
  RiLayoutGridLine,
  RiMenuLine,
  RiNotification3Line,
} from 'react-icons/ri';
import { InfoBanner } from '../../ui/InfoBanner';
import { Spinner } from '../../ui/Spinner';
import { DynamicRecordListView } from '../../../pages/DynamicRecordList/DynamicRecordList.view';
import { InstallAppBanner } from '../InstallAppBanner';
import { NotificationBanner } from '../NotificationBanner';
import { RecordDialogOutlet } from '../RecordDialogOutlet';
import { DockPanel } from '../DockPanel';
import { WorkspaceDockProvider } from '../../../../stores/WorkspaceDockContext';
import { getScreenIcon } from '../../../shared/screenIcons';
import { useT } from '../../../shared/i18n/useT';
import { MobileCreate } from './MobileCreate';
import { MobileMenu } from './MobileMenu';
import { MobileMore } from './MobileMore';
import { MobilePage } from './MobilePage';
import { MobileRecord } from './MobileRecord';
import { useMobileShellViewModel } from './MobileShell.viewmodel';
import type { MobileBarIcons, MobilePane } from './MobileShell.viewmodel';
import { S } from './MobileShell.styles';

const BAR_ICONS: MobileBarIcons = {
  home: <RiHome5Line />,
  menu: <RiLayoutGridLine />,
  tasks: <RiCheckboxCircleLine />,
  notifications: <RiNotification3Line />,
  more: <RiMenuLine />,
};

const Loading: React.FC = () => <S.Centered><Spinner /></S.Centered>;

const PaneContent: React.FC<{ pane: MobilePane }> = ({ pane }) => {
  const t = useT('core.ui');
  switch (pane.kind) {
    case 'list':
      return <DynamicRecordListView tabKey={pane.tabKey} />;
    case 'record':
      return <MobileRecord tabKey={pane.tabKey} active={pane.active} />;
    case 'create':
      return <MobileCreate tabKey={pane.tabKey} />;
    case 'page':
      return pane.Component
        ? <MobilePage Component={pane.Component} tabKey={pane.tabKey} active={pane.active} />
        : null;
    case 'redirect':
      return <Loading />;
    default:
      return <S.Notice><InfoBanner variant="info" message={t('phone.unavailable')} /></S.Notice>;
  }
};

const MobileShellContent: React.FC = () => {
  const t = useT('core.ui');
  const vm = useMobileShellViewModel();

  return (
    <S.Root $typing={vm.typing}>
      {vm.title !== null && !vm.typing && (
        <S.Header>
          {vm.goBack && (
            <S.Back type="button" onClick={vm.goBack} aria-label={t('phone.back')}>
              <RiArrowLeftLine size={22} />
            </S.Back>
          )}
          <S.Title $inset={!vm.goBack}>{vm.title}</S.Title>
        </S.Header>
      )}
      {vm.view === 'menu' && <InstallAppBanner />}

      <S.Body>
        {vm.initError && <S.Notice><InfoBanner message={t('error.db-connect')} /></S.Notice>}
        {!vm.initError && !vm.ready && <Loading />}
        {!vm.initError && vm.ready && (
          <>
            <S.Pane $active={vm.view === 'menu'}><MobileMenu barPageKeys={vm.barPageKeys} active={vm.view === 'menu'} hasHomeWidgets={vm.hasHomeWidgets} /></S.Pane>
            {vm.view === 'more' && <S.Pane $active><MobileMore panels={vm.morePanels} onOpenPanel={vm.openPanel} /></S.Pane>}
            {vm.panes.map((pane) => (
              <S.Pane key={pane.tabKey} $active={pane.active}>
                <React.Suspense fallback={<Loading />}><PaneContent pane={pane} /></React.Suspense>
              </S.Pane>
            ))}
            {vm.view === 'panel' && !vm.activePanel && (
              <S.Notice><InfoBanner variant="info" message={t('phone.unavailable')} /></S.Notice>
            )}
            {vm.panels.map(({ panel, instanceKey }) => (
              <DockPanel key={instanceKey} panel={panel} hidden={vm.activePanel?.key !== panel.key} />
            ))}
          </>
        )}
      </S.Body>

      <S.Bar $hidden={vm.typing}>
        {vm.bar.map((item) => (
          <S.BarItem
            key={item.key}
            type="button"
            $active={item.active}
            aria-current={item.active ? 'page' : undefined}
            onClick={() => vm.openBarItem(item.key)}
          >
            <S.BarIcon>
              {item.key === 'panel' ? getScreenIcon(item.icon ?? '', 24) : BAR_ICONS[item.key === 'menu' && vm.hasHomeWidgets ? 'home' : item.key]}
              {item.badge && <S.BarBadge>{item.badge}</S.BarBadge>}
            </S.BarIcon>
            {item.label}
          </S.BarItem>
        ))}
      </S.Bar>

      <NotificationBanner />
      <RecordDialogOutlet />
    </S.Root>
  );
};

/**
 * A casca do espaço de trabalho no celular (#157): uma tela por vez, leitura, e as portas embaixo. As abas
 * de trás na pilha ficam montadas e escondidas, como no painel do computador — e os painéis do dock também
 * (#160): sair da conversa para conferir um registro não pode interrompê-la.
 */
export const MobileShell: React.FC = () => (
  <WorkspaceDockProvider>
    <MobileShellContent />
  </WorkspaceDockProvider>
);

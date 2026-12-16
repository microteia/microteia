import React from 'react';
import { Navigate } from 'react-router-dom';
import { FullPageSpinner, Spinner } from '../../ui/Spinner';
import { DesktopShell, PhoneShell } from './shells';
import { useWorkspaceEntryViewModel } from './WorkspaceEntry.viewmodel';

/** A entrada do espaço de trabalho: escolhe a casca e só baixa a que vai mostrar. */
export const WorkspaceEntry: React.FC = () => {
  const vm = useWorkspaceEntryViewModel();
  if (vm.kind === 'redirect') return <Navigate to={vm.to} replace />;
  return (
    <React.Suspense fallback={<FullPageSpinner><Spinner size={40} /></FullPageSpinner>}>
      {vm.kind === 'phone' ? <PhoneShell /> : <DesktopShell />}
    </React.Suspense>
  );
};

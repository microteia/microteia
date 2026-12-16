import { useSyncExternalStore } from 'react';
import { readShellPreference, subscribeShellPreference } from '../infrastructure/device/shellPreference';
import type { ShellPreference } from '../infrastructure/device/shellPreference';

export const useShellPreference = (): ShellPreference =>
  useSyncExternalStore(subscribeShellPreference, readShellPreference);

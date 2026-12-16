import { useCallback, useState } from 'react';
import { isPhone } from '../../../../infrastructure/device/isPhone';
import { saveShellPreference } from '../../../../infrastructure/device/shellPreference';

export interface PhoneVersionBannerViewModel {
  visible: boolean;
  openPhoneVersion: () => void;
}

export const usePhoneVersionBannerViewModel = (): PhoneVersionBannerViewModel => {
  const [visible] = useState(isPhone);
  // Mudar a escolha basta: a entrada (`WorkspaceEntry`) a acompanha e troca a casca.
  const openPhoneVersion = useCallback(() => saveShellPreference('phone'), []);
  return { visible, openPhoneVersion };
};

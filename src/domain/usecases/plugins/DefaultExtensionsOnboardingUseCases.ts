import type { IExtensionOnboardingRepository } from '../../repositories/IExtensionOnboardingRepository';
import type { DefaultExtensionsOnboarding } from '../../schema/plugin/defaultExtensions';

export type SubscribeDefaultExtensionsOnboardingUseCase = {
  execute: (
    tenantId: string,
    onChange: (onboarding: DefaultExtensionsOnboarding | null) => void,
    onError: (error: Error) => void,
  ) => () => void;
};

export const makeSubscribeDefaultExtensionsOnboardingUseCase = (
  repo: IExtensionOnboardingRepository,
): SubscribeDefaultExtensionsOnboardingUseCase => ({
  execute: (tenantId, onChange, onError) => repo.subscribe(tenantId, onChange, onError),
});

export type ResumeDefaultExtensionsOnboardingUseCase = {
  execute: (tenantId: string) => Promise<void>;
};

export const makeResumeDefaultExtensionsOnboardingUseCase = (
  repo: IExtensionOnboardingRepository,
): ResumeDefaultExtensionsOnboardingUseCase => ({
  execute: (tenantId) => repo.resume(tenantId),
});

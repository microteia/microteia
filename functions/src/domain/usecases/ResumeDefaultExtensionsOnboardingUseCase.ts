export type ResumeDefaultExtensionsOnboardingUseCase = {
  /** `running`: há extensão padrão sendo instalada (ou a instalação acabou de ser retomada). */
  execute: (tenantId: string) => Promise<{ running: boolean }>;
};

/**
 * O portão de quem entra pede que a instalação das padrão continue (#59, fase 3). Quem instala é o
 * servidor, numa corrente de disparos; isto só a reacorda quando um passo caiu no meio e a trava venceu.
 *
 * Qualquer membro pode pedir: retomar não escolhe nada — a lista foi fixada na criação do escritório, e
 * só diminui. É o que deixa o portão de quem não tem `extensions.manage` destravar um escritório parado.
 */
export const makeResumeDefaultExtensionsOnboardingUseCase = (deps: {
  onboarding: { resume(tenantId: string): Promise<boolean> };
}): ResumeDefaultExtensionsOnboardingUseCase => ({
  execute: async (tenantId) => ({ running: await deps.onboarding.resume(tenantId) }),
});

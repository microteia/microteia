import type { DefaultExtensionsOnboarding } from '../schema/plugin/defaultExtensions';

/**
 * A lista de extensões padrão que o escritório novo ainda tem a instalar
 * (`tenants/{id}/extension_onboarding/defaults`). O servidor a cria na criação do escritório e a
 * instala (#59, fase 3); o navegador só a acompanha.
 */
export interface IExtensionOnboardingRepository {
  /** `null` quando o escritório não tem lista — o caso de quase todos. */
  subscribe(
    tenantId: string,
    onChange: (onboarding: DefaultExtensionsOnboarding | null) => void,
    onError: (error: Error) => void,
  ): () => void;
  /** Pede ao servidor que retome a instalação, se ela parou no meio. */
  resume(tenantId: string): Promise<void>;
}

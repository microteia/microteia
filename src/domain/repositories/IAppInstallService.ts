import type { AppInstallOffer } from '../entities/AppInstall';

/** A instalação do app NESTE navegador. É do aparelho, e não da pessoa nem do escritório. */
export interface IAppInstallService {
  offer(): AppInstallOffer;
  /** O navegador decide sozinho quando a instalação fica disponível; quem mostra a oferta assina. */
  subscribe(listener: () => void): () => void;
  /** Abre o diálogo do navegador. Só de um gesto da pessoa, e só com a oferta em `prompt`. */
  install(): Promise<void>;
  /** A pessoa não quer ser convidada de novo neste aparelho. */
  dismiss(): void;
}

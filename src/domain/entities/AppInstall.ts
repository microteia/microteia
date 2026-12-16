/**
 * O que dá para oferecer NESTE aparelho sobre instalar o app:
 *
 * - `prompt`: o navegador deixa o app abrir o diálogo de instalação dele.
 * - `manual`: instala, mas só pela mão da pessoa (no iPhone nenhum site pode abrir o diálogo).
 * - `none`: não há o que oferecer — já instalado, não é telefone, dispensado, ou o navegador não instala.
 */
export type AppInstallOffer = 'none' | 'prompt' | 'manual';

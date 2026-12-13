/**
 * Um módulo carregado na PRIMEIRA chamada, e não quando o arquivo é importado.
 *
 * Toda Cloud Function carrega o código inteiro dela ao iniciar, e o container de DI alcança todos os
 * serviços — então um gatilho que só grava uma linha de auditoria carregava junto o gerador de PDF, o
 * de Word, o cliente IMAP, o parser de e-mail e o SMTP: ~70 MiB de 131, num serviço de 256 MiB. Numa
 * instalação de produção, uns dez gatilhos estouravam a memória por isso (#140).
 *
 * O tipo vem de um `import type`, que o compilador apaga; o valor vem do `require` daqui, na hora do
 * uso. Síncrono de propósito: parte de quem usa (o construtor do Word, a geração da chave VAPID) não é
 * assíncrona, e um `await import()` obrigaria a mudar a forma dela.
 */
export const lazyModule = <T>(load: () => T): (() => T) => {
  let loaded: { value: T } | null = null;
  return () => {
    loaded ??= { value: load() };
    return loaded.value;
  };
};

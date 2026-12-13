/**
 * A CPU de um gatilho de evento ou agendado: a da 1ª geração para a memória dele — 0,167 vCPU com 256
 * MiB, 0,333 com 512, 0,583 com 1 GiB —, e não 1 vCPU inteira.
 *
 * Cada instância de pé, a ociosa inclusive por uns 15 minutos, segura a CPU dela contra a cota de CPU do
 * Cloud Run por projeto e região, e um projeto novo nasce com 20 vCPU. Com 1 vCPU por function, uma
 * rajada de gravações acordava sete ou oito gatilhos por registro e esgotava a cota: centenas de recusas
 * por minuto numa instalação de produção, e o deploy falhando no health check (#140). Com a fração, cabem
 * seis vezes mais instâncias na mesma cota.
 *
 * CPU abaixo de 1 obriga `concurrency` 1 (o `firebase` põe sozinho), e isso também acaba com o estouro de
 * memória de vários eventos dividindo uma instância de 256 MiB. Quem espera por um gatilho não é uma
 * pessoa: alguns segundos a mais de partida a frio não aparecem para ninguém. As callables ficam com 1
 * vCPU, porque é nelas que alguém espera a resposta.
 */
export const EVENT_TRIGGER_CPU = { cpu: 'gcf_gen1' } as const;

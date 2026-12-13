/**
 * As três bibliotecas de documento são módulos `export =` (uma classe ou uma instância), e o backend
 * compila para CommonJS sem `esModuleInterop`: nesse arranjo `import = require` é a única forma que o
 * TypeScript tipa como construtor — `import * as` vira namespace sem assinatura de construção, e no
 * `pdfmake` ainda tiraria o `this` dos métodos da instância.
 *
 * Elas são carregadas na primeira chamada (`lazyModule`): somam ~45 MiB, e só quem gera documento
 * precisa delas (#140). O `import type` dá o tipo sem carregar nada.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- só o tipo de um módulo `export =`; o compilador apaga a linha.
import type DocxtemplaterClass = require('docxtemplater');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- só o tipo de um módulo `export =`; o compilador apaga a linha.
import type PizZipClass = require('pizzip');
// eslint-disable-next-line @typescript-eslint/no-require-imports -- só o tipo de um módulo `export =`; o compilador apaga a linha.
import type PdfmakeInstance = require('pdfmake');
import { lazyModule } from '../lazyModule';

export type Docxtemplater = DocxtemplaterClass;
export type DocxtemplaterModule = DocxtemplaterClass.DXT.Module;

// eslint-disable-next-line @typescript-eslint/no-require-imports -- carga tardia de módulo `export =`; ver o comentário do arquivo.
export const loadDocxtemplater = lazyModule((): typeof DocxtemplaterClass => require('docxtemplater'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- carga tardia de módulo `export =`; ver o comentário do arquivo.
export const loadPizZip = lazyModule((): typeof PizZipClass => require('pizzip'));
// eslint-disable-next-line @typescript-eslint/no-require-imports -- carga tardia de módulo `export =`; ver o comentário do arquivo.
export const loadPdfmake = lazyModule((): typeof PdfmakeInstance => require('pdfmake'));

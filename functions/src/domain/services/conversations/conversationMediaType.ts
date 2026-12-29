const startsWith = (data: Buffer, bytes: readonly number[], at = 0): boolean =>
  data.length >= at + bytes.length && bytes.every((byte, index) => data[at + index] === byte);
const ascii = (value: string): number[] => [...value].map((char) => char.charCodeAt(0));

const SIGNATURES: readonly [string, (data: Buffer) => boolean][] = [
  ['image/jpeg', (data) => startsWith(data, [0xff, 0xd8, 0xff])],
  ['image/png', (data) => startsWith(data, [0x89, 0x50, 0x4e, 0x47])],
  ['image/webp', (data) => startsWith(data, ascii('RIFF')) && startsWith(data, ascii('WEBP'), 8)],
  ['image/gif', (data) => startsWith(data, ascii('GIF8'))],
  ['application/pdf', (data) => startsWith(data, ascii('%PDF-'))],
  ['audio/ogg', (data) => startsWith(data, ascii('OggS'))],
  ['audio/mpeg', (data) => startsWith(data, ascii('ID3')) || startsWith(data, [0xff, 0xfb])],
  ['audio/amr', (data) => startsWith(data, ascii('#!AMR'))],
];

/** O que o navegador executaria se abrisse, ou diz ser imagem sem ter cara de uma. */
const UNSAFE = /^(image\/|text\/html|text\/xml|application\/(xhtml|xml|javascript|x-javascript)|text\/javascript)/i;
const MIME = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;

/**
 * O tipo com que o arquivo é guardado sai dos primeiros bytes, e não do que quem mandou declarou: ele é
 * servido a quem atende, e um HTML com nome de foto abriria como página.
 */
export const conversationMediaType = (data: Buffer, declared: string): { contentType: string; inline: boolean } => {
  const known = SIGNATURES.find(([, matches]) => matches(data))?.[0];
  if (known) return { contentType: known, inline: true };
  const clean = declared.split(';')[0].trim().toLowerCase();
  // MP4 e M4A dividem a mesma marca, e só o declarado diz qual dos dois é.
  if (startsWith(data, ascii('ftyp'), 4)) return { contentType: clean.startsWith('audio/') ? 'audio/mp4' : 'video/mp4', inline: true };
  return { contentType: MIME.test(clean) && !UNSAFE.test(clean) ? clean : 'application/octet-stream', inline: false };
};

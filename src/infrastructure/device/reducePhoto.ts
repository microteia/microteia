/** Uma foto já boa para enviar como está: refazê-la só perderia nitidez. Vale para o que não guarda local. */
const KEEP_BELOW_BYTES = 1024 * 1024;

const JPEG_QUALITY = 0.85;

/** O tamanho que cabe em `maxEdge`, na mesma proporção. Nunca aumenta. */
export const fitWithin = (width: number, height: number, maxEdge: number): { width: number; height: number } => {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
};

export const asJpegName = (name: string): string => `${name.replace(/\.[^./\\]+$/, '') || 'photo'}.jpg`;

/** GIF (animado) e SVG (que nem é foto) perderiam o que são. */
const isPhoto = (file: File): boolean =>
  file.type.startsWith('image/') && file.type !== 'image/gif' && file.type !== 'image/svg+xml';

const load = async (file: File): Promise<HTMLImageElement> => {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
};

/**
 * A foto no tamanho em que será lida, em JPEG. Uma de celular tem 4 MB e 4000 px, e nenhum modelo usa isso.
 *
 * Redesenhar também tira os metadados — inclusive o LOCAL onde a foto foi feita, que a pessoa não sabe que
 * está ali. Por isso o JPEG é sempre refeito, mesmo pequeno.
 *
 * O que o navegador não sabe abrir (HEIC fora do Safari) volta como veio: quem recebe decide o que fazer.
 */
export const reducePhoto = async (file: File, maxEdge: number): Promise<File> => {
  if (!isPhoto(file)) return file;
  try {
    const image = await load(file);
    const { width, height } = fitWithin(image.naturalWidth, image.naturalHeight, maxEdge);
    const fits = width === image.naturalWidth && height === image.naturalHeight;
    if (fits && file.type === 'image/png' && file.size <= KEEP_BELOW_BYTES) return file;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) return file;
    // O JPEG não tem transparência, e o que é transparente viraria preto.
    context.fillStyle = 'white';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => { canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY); });
    return blob ? new File([blob], asJpegName(file.name), { type: 'image/jpeg' }) : file;
  } catch {
    return file;
  }
};

import { LOGO_MAX_PIXELS, LOGO_MAX_STORED_BYTES } from '@rayrecords/shared';

/** A picture bigger than this is not a logo; it is refused before it is even decoded. */
export const LOGO_MAX_BYTES = 4 * 1024 * 1024;

/** Grey levels kept: sixteen look the same on a thermal head and make the PNG much lighter. */
const GREY_LEVELS = 16;

/** Smallest a logo is shrunk to while looking for one that fits the server's byte limit. */
const MIN_WIDTH = 96;

/** Bytes of the file inside a PNG data URL. */
export function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/**
 * An image file as a logo, ready for the account: at most the size of a 58 mm head's dots on each
 * side, in sixteen grey tones on white (a thermal head prints no colour and a transparent
 * background would print black). If the PNG still weighs more than the server accepts, it is shrunk
 * step by step until it fits; if it never does, the image is refused.
 */
export async function imageToLogo(file: Blob): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('El archivo no es una imagen.');
  if (file.size > LOGO_MAX_BYTES) throw new Error('La imagen es demasiado grande (máximo 4 MB).');

  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error('No se pudo leer la imagen.');
  });
  try {
    let scale = Math.min(1, LOGO_MAX_PIXELS / bitmap.width, LOGO_MAX_PIXELS / bitmap.height);
    for (;;) {
      const logo = draw(bitmap, scale);
      if (dataUrlBytes(logo) <= LOGO_MAX_STORED_BYTES) return logo;
      if (bitmap.width * scale <= MIN_WIDTH) {
        throw new Error('La imagen es demasiado compleja para un logo. Prueba con una más simple.');
      }
      scale *= 0.8;
    }
  } finally {
    bitmap.close();
  }
}

function draw(bitmap: ImageBitmap, scale: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No se pudo preparar la imagen.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.filter = 'grayscale(1)';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const step = 255 / (GREY_LEVELS - 1);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const grey = Math.round(Math.round(pixels.data[i]! / step) * step);
    pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = grey;
  }
  context.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/png');
}

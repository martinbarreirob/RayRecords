/**
 * Dots per millimetre of a 203 dpi thermal head, the resolution of almost every receipt printer.
 * One pixel of the printed logo is drawn as exactly one dot, so neither the browser nor the driver
 * has to resample it.
 */
export const DOTS_PER_MM = 8;

/** Dots a CSS pixel spans on paper (a CSS pixel is 1/96 in), to print the logo as big as on screen. */
const DOTS_PER_CSS_PX = (25.4 / 96) * DOTS_PER_MM;

/** A logo ready to be printed: pure black and white, and how many dots wide it is. */
export interface PrintableLogo {
  src: string;
  widthDots: number;
}

/**
 * Turns RGBA pixels into pure black and white in place, with Floyd–Steinberg error diffusion. A
 * thermal head only burns a dot or leaves it blank: the drivers of cheap receipt printers turn every
 * grey into white (or into a solid block), which is why a greyscale logo can come out empty. Spread
 * as dots, the greys survive. Transparent pixels count as paper.
 */
export function ditherToMonochrome(data: Uint8ClampedArray, width: number, height: number): void {
  const grey = new Float32Array(width * height);
  for (let i = 0; i < grey.length; i++) {
    const alpha = data[i * 4 + 3]! / 255;
    const luma = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
    grey[i] = luma * alpha + 255 * (1 - alpha);
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const value = grey[i]! < 128 ? 0 : 255;
      const error = grey[i]! - value;
      grey[i] = value;
      if (x + 1 < width) grey[i + 1]! += (error * 7) / 16;
      if (y + 1 < height) {
        if (x > 0) grey[i + width - 1]! += (error * 3) / 16;
        grey[i + width]! += (error * 5) / 16;
        if (x + 1 < width) grey[i + width + 1]! += error / 16;
      }
    }
  }

  for (let i = 0; i < grey.length; i++) {
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = grey[i]!;
    data[i * 4 + 3] = 255;
  }
}

/**
 * The account's logo as the printer needs it: as wide on paper as the preview draws it (its CSS
 * pixels, capped at `maxDots`, the printable width of the roll), resampled smoothly to the head's
 * dots and then dithered to black and white. The last copy is kept, so printing the same logo again
 * costs nothing.
 */
export async function printableLogo(dataUrl: string, maxDots: number): Promise<PrintableLogo> {
  const key = `${maxDots}:${dataUrl}`;
  if (last?.key !== key) {
    const logo = convert(dataUrl, maxDots);
    last = { key, logo };
    logo.catch(() => {
      if (last?.key === key) last = undefined;
    });
  }
  return last.logo;
}

let last: { key: string; logo: Promise<PrintableLogo> } | undefined;

async function convert(dataUrl: string, maxDots: number): Promise<PrintableLogo> {
  const image = new Image();
  image.src = dataUrl;
  await image.decode();

  const scale = Math.min(DOTS_PER_CSS_PX, maxDots / image.naturalWidth);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('No canvas to convert the logo.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);

  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  ditherToMonochrome(pixels.data, canvas.width, canvas.height);
  context.putImageData(pixels, 0, 0);
  return { src: canvas.toDataURL('image/png'), widthDots: canvas.width };
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const DATA_URL_PREFIX = 'data:image/png;base64,';

/** Width and height from the IHDR chunk, or null when the bytes do not start like a PNG. */
export function pngSize(bytes: Buffer): { width: number; height: number } | null {
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(SIGNATURE)) return null;
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/** The PNG inside a `data:image/png;base64,` URL (already shaped by the schema), or null. */
export function dataUrlToPng(dataUrl: string): Buffer | null {
  if (!dataUrl.startsWith(DATA_URL_PREFIX)) return null;
  return Buffer.from(dataUrl.slice(DATA_URL_PREFIX.length), 'base64');
}

export function pngToDataUrl(bytes: Buffer): string {
  return DATA_URL_PREFIX + bytes.toString('base64');
}

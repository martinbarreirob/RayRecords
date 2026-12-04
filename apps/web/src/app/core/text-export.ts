/**
 * Getting text out of the app: as a downloaded file or on the clipboard. Used by the list export
 * and the element inspector.
 */

/** What to tell the user when `copyText` could not copy. */
export const COPY_FAILED = 'No se pudo copiar al portapapeles.';

/** Downloads `text` as a file called `name`. */
export function downloadText(name: string, text: string, type = 'text/plain'): void {
  downloadBlob(name, new Blob([text], { type: `${type};charset=utf-8` }));
}

/** Downloads a file the app already holds (one the server wrote, say) as `name`. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  // In the document for the click, and the address kept until the download has started: some
  // browsers ignore a detached link or lose the file when the address is released at once.
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Copies `text`; resolves to whether it worked. The clipboard API only exists on a secure origin
 * (HTTPS or localhost), so over plain HTTP it falls back to copying from a hidden field.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      field.remove();
    }
  }
}

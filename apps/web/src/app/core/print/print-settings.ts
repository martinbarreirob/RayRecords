import { Injectable, signal } from '@angular/core';
import { PAPER_WIDTHS, type PaperWidth } from '@rayrecords/shared';
import { DEFAULT_RECEIPT_TEXT, RECEIPT_TEXTS, type ReceiptText } from './receipt-html';

export const PRINT_SETTINGS_KEY = 'rayrecords.print';

/**
 * What the printer of this device needs: the width of its roll and how thick the text must be for
 * its head to print it dark enough. It is kept in the browser because
 * the printer is the device's; the business that heads the receipts is on the account instead.
 */
export interface PrintSettings {
  width: PaperWidth;
  text: ReceiptText;
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = { width: 80, text: DEFAULT_RECEIPT_TEXT };

/** A saved value read back as it is: anything unexpected falls to the default. */
export function parsePrintSettings(raw: string | null): PrintSettings {
  if (!raw) return DEFAULT_PRINT_SETTINGS;
  try {
    const value = JSON.parse(raw) as Partial<Record<string, unknown>>;
    const width = PAPER_WIDTHS.find((option) => option === value['width']);
    const text = RECEIPT_TEXTS.find((option) => option === value['text']);
    return {
      width: width ?? DEFAULT_PRINT_SETTINGS.width,
      text: text ?? DEFAULT_PRINT_SETTINGS.text,
    };
  } catch {
    return DEFAULT_PRINT_SETTINGS;
  }
}

/** The printing settings of this device, saved in `localStorage` each time they change. */
@Injectable({ providedIn: 'root' })
export class PrintSettingsStore {
  readonly settings = signal<PrintSettings>(read());

  save(settings: PrintSettings): void {
    this.settings.set(settings);
    try {
      localStorage.setItem(PRINT_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Blocked storage: the settings last until the page is closed.
    }
  }
}

function read(): PrintSettings {
  try {
    return parsePrintSettings(localStorage.getItem(PRINT_SETTINGS_KEY));
  } catch {
    return DEFAULT_PRINT_SETTINGS;
  }
}

import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PRINT_SETTINGS,
  PRINT_SETTINGS_KEY,
  PrintSettingsStore,
  parsePrintSettings,
} from './print-settings';

describe('parsePrintSettings', () => {
  it('falls back to the defaults for nothing or for garbage', () => {
    expect(parsePrintSettings(null)).toEqual(DEFAULT_PRINT_SETTINGS);
    expect(parsePrintSettings('{not json')).toEqual(DEFAULT_PRINT_SETTINGS);
  });

  it('ignores what an older version saved besides the width', () => {
    const settings = parsePrintSettings(JSON.stringify({ shop: { name: 'Tienda' }, width: 70 }));
    expect(settings).toEqual({ width: 80, text: 'bold' });
  });

  it('keeps the text option chosen and drops an unknown one', () => {
    expect(parsePrintSettings(JSON.stringify({ text: 'consolas' })).text).toBe('consolas');
    expect(parsePrintSettings(JSON.stringify({ text: 'large' })).text).toBe('large');
    expect(parsePrintSettings(JSON.stringify({ text: 'tiny' })).text).toBe('bold');
  });

  it('accepts the two roll widths', () => {
    expect(parsePrintSettings(JSON.stringify({ width: 58 })).width).toBe(58);
    expect(parsePrintSettings(JSON.stringify({ width: 80 })).width).toBe(80);
  });
});

describe('PrintSettingsStore', () => {
  beforeEach(() => localStorage.clear());

  it('saves in the browser and starts from it next time', () => {
    const settings = { width: 58 as const, text: 'consolas' as const };
    TestBed.inject(PrintSettingsStore).save(settings);
    expect(JSON.parse(localStorage.getItem(PRINT_SETTINGS_KEY)!)).toEqual(settings);

    TestBed.resetTestingModule();
    expect(TestBed.inject(PrintSettingsStore).settings()).toEqual(settings);
  });
});

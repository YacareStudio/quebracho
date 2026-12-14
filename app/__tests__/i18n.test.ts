import { describe, expect, it } from 'vitest';
import { t, translations } from '../i18n';

/** Flatten nested translation objects into dotted keys. */
function keys(obj: unknown, prefix = ''): string[] {
  if (typeof obj !== 'object' || obj === null) return [prefix];
  return Object.entries(obj).flatMap(([k, v]) => keys(v, prefix ? `${prefix}.${k}` : k));
}

describe('i18n', () => {
  it('has exactly the same keys in Spanish and English', () => {
    expect(keys(translations.en).sort()).toEqual(keys(translations.es).sort());
  });

  it('interpolates variables', () => {
    expect(t('es', 'errors.openFile', { name: 'a.ts', error: 'x' })).toBe('No se pudo abrir a.ts: x');
    expect(t('en', 'errors.saveFile', { name: 'a', error: 'b' })).toBe('Could not save a: b');
  });
});

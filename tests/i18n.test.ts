import { describe, it, expect } from 'vitest';
import { translations } from '../src/lib/i18n';

describe('i18n translations', () => {
  it('has identical key sets across all locales', () => {
    const enKeys = Object.keys(translations.en).sort();
    for (const lang of ['es', 'pt'] as const) {
      const langKeys = Object.keys(translations[lang]).sort();
      expect(langKeys).toEqual(enKeys);
    }
  });

  it('has no leftover ArtyMD branding in translations', () => {
    const all = Object.values(translations).flatMap(l => Object.values(l));
    for (const text of all) {
      expect(text).not.toMatch(/ArtyMD|Arty|artymd/i);
    }
  });
});

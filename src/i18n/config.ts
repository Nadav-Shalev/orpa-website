/**
 * Single source of truth for supported locales. Imported by astro.config.ts — do not duplicate
 * the locale list anywhere else.
 */
export const locales = ['he', 'en'] as const;

export type Locale = (typeof locales)[number];

export const defaultLocale: Locale = 'he';

export type TextDirection = 'rtl' | 'ltr';

export interface LocaleMeta {
  /** Value for `<html dir>`. */
  dir: TextDirection;
  /** Language name written in that language (used by language switchers). */
  label: string;
}

export const localeMeta: Record<Locale, LocaleMeta> = {
  he: { dir: 'rtl', label: 'עברית' },
  en: { dir: 'ltr', label: 'English' },
};

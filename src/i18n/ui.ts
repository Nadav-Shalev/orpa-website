import type { Locale } from './config';

/**
 * Static UI strings. Hebrew is the source dictionary; every other locale must define exactly the
 * same keys (enforced by the `Record<UiKey, string>` type below and by tests/unit/i18n.test.ts).
 *
 * Page content will come from the CMS later (ORPA-004). Only interface chrome belongs here.
 */
const he = {
  'site.name': 'ערפה דולב',
  'site.description': 'האתר של ערפה דולב נמצא בהקמה.',
  'a11y.skipToContent': 'דילוג לתוכן הראשי',
  'nav.label': 'ניווט ראשי',
  'nav.home': 'דף הבית',
  'nav.about': 'אודות',
  'languageSwitcher.label': 'בחירת שפה',
  'footer.rights': 'כל הזכויות שמורות.',
  'home.title': 'ברוכים הבאים',
  'home.intro': 'האתר נמצא בבנייה. תוכן מלא יתווסף בקרוב.',
  'about.title': 'אודות',
  'about.intro': 'זהו עמוד זמני לבדיקת הניווט והפריסה.',
  'demo.heading': 'רכיב אינטראקטיבי (בדיקה)',
  'demo.button': 'לחצו כאן',
  'demo.count': 'מספר לחיצות',
};

export type UiKey = keyof typeof he;

const en: Record<UiKey, string> = {
  'site.name': 'Orpa Dolev',
  'site.description': "Orpa Dolev's website is under construction.",
  'a11y.skipToContent': 'Skip to main content',
  'nav.label': 'Main navigation',
  'nav.home': 'Home',
  'nav.about': 'About',
  'languageSwitcher.label': 'Choose language',
  'footer.rights': 'All rights reserved.',
  'home.title': 'Welcome',
  'home.intro': 'This website is under construction. Full content is coming soon.',
  'about.title': 'About',
  'about.intro': 'This is a placeholder page for testing navigation and layout.',
  'demo.heading': 'Interactive component (test)',
  'demo.button': 'Click me',
  'demo.count': 'Clicks',
};

export const ui: Record<Locale, Record<UiKey, string>> = { he, en };

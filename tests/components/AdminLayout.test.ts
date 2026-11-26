import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, describe, expect, it } from 'vitest';

import AdminLayout from '@/layouts/AdminLayout.astro';

let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

const renderLayout = (locale: 'he' | 'en') =>
  container.renderToString(AdminLayout, {
    props: { locale, title: 'Title' },
    slots: { default: '<p>slot content</p>' },
    partial: false,
  });

describe('AdminLayout', () => {
  it('renders the admin area in Hebrew, right-to-left, by default locale', async () => {
    const html = await renderLayout('he');
    expect(html).toMatch(/<html[^>]*\blang="he"/);
    expect(html).toMatch(/<html[^>]*\bdir="rtl"/);
    expect(html).toContain('<title>Title | ניהול האתר</title>');
  });

  it('supports English left-to-right', async () => {
    const html = await renderLayout('en');
    expect(html).toMatch(/<html[^>]*\bdir="ltr"/);
  });

  it('is never indexed by search engines', async () => {
    expect(await renderLayout('he')).toContain('<meta name="robots" content="noindex, nofollow">');
  });

  it('has a skip link and header/main landmarks', async () => {
    const html = await renderLayout('he');
    expect(html).toContain('href="#main-content"');
    expect(html).toMatch(/<header[\s>]/);
    expect(html).toMatch(/<main[^>]*id="main-content"[^>]*>[\s\S]*slot content[\s\S]*<\/main>/);
  });
});

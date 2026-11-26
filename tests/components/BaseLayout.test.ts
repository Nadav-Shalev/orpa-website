import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, describe, expect, it } from 'vitest';

import BaseLayout from '@/layouts/BaseLayout.astro';

// The Container API is still experimental in Astro 7. If it breaks after an upgrade, the
// build-output suite (tests/build) covers the same guarantees against the real build.
let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

async function renderLayout(locale: 'he' | 'en', path: string) {
  return container.renderToString(BaseLayout, {
    props: { locale, path },
    slots: { default: '<p>slot content</p>' },
    partial: false,
  });
}

describe('BaseLayout', () => {
  it('renders Hebrew pages right-to-left', async () => {
    const html = await renderLayout('he', '/about');
    expect(html).toMatch(/<html[^>]*\blang="he"/);
    expect(html).toMatch(/<html[^>]*\bdir="rtl"/);
  });

  it('renders English pages left-to-right', async () => {
    const html = await renderLayout('en', '/about');
    expect(html).toMatch(/<html[^>]*\blang="en"/);
    expect(html).toMatch(/<html[^>]*\bdir="ltr"/);
  });

  it('renders the slot inside the main landmark with a skip link to it', async () => {
    const html = await renderLayout('he', '/');
    expect(html).toContain('href="#main-content"');
    expect(html).toMatch(/<main[^>]*id="main-content"[^>]*>[\s\S]*slot content[\s\S]*<\/main>/);
  });

  it('links the language switcher to the same page in the other locale', async () => {
    const he = await renderLayout('he', '/about');
    expect(he).toMatch(/<a[^>]*href="\/en\/about"[^>]*hreflang="en"/);

    const en = await renderLayout('en', '/about');
    expect(en).toMatch(/<a[^>]*href="\/he\/about"[^>]*hreflang="he"/);
  });

  it('marks the current navigation item with aria-current', async () => {
    const html = await renderLayout('en', '/about');
    expect(html).toMatch(/<a[^>]*href="\/en\/about"[^>]*aria-current="page"/);
    expect(html).not.toMatch(/<a[^>]*href="\/en"[^>]*aria-current="page"/);
  });

  it('shows the localized brand name', async () => {
    expect(await renderLayout('he', '/')).toContain('ערפה דולב');
    expect(await renderLayout('en', '/')).toContain('Orpa Dolev');
  });
});

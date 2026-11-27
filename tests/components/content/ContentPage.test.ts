import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { beforeAll, describe, expect, it } from 'vitest';

import ContentPage from '@/components/content/ContentPage.astro';
import BaseLayout from '@/layouts/BaseLayout.astro';
import type { Mark, RichTextDoc, TextNode } from '@/lib/content/rich-text';
import type { ArticleContent, PageContent } from '@/lib/content/schema';

// The minimal public renderer (ORPA-004): escaping, links, media gate, sections, and the layout's
// locale-specific canonical / hreflang for CMS pages.
let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});

const text = (value: string, marks?: Mark[]): TextNode =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };

function article(body: unknown[], overrides: Partial<ArticleContent> = {}): ArticleContent {
  return {
    schemaVersion: 1,
    title: 'כותרת <b>לא מודגשת</b>',
    summary: 'תקציר',
    body: { type: 'doc', content: body } as RichTextDoc,
    categoryIds: [],
    seo: {},
    ...overrides,
  };
}

const render = (
  content: ArticleContent | PageContent,
  categories: { id: string; name: string }[] = [],
) =>
  container.renderToString(ContentPage, {
    props: {
      locale: 'he',
      documentType: 'schemaVersion' in content && 'sections' in content ? 'page' : 'article',
      content,
      categories,
    },
  });

describe('ContentPage / RichText', () => {
  it('escapes all text (no HTML injection through content)', async () => {
    const html = await render(
      article([{ type: 'paragraph', content: [text('<script>alert(1)</script>')] }]),
    );
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('כותרת &lt;b&gt;לא מודגשת&lt;/b&gt;');
  });

  it('renders headings, lists, quotes, marks, and line breaks', async () => {
    const html = await render(
      article([
        {
          type: 'heading',
          attrs: { level: 3, textAlign: 'center' },
          content: [text('כותרת משנה')],
        },
        {
          type: 'paragraph',
          attrs: { dir: 'ltr' },
          content: [
            text('bold', [{ type: 'bold' }, { type: 'italic' }]),
            { type: 'hardBreak' },
            text('x'),
          ],
        },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [text('פריט')] }] },
          ],
        },
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [text('שלוש')] }] },
          ],
        },
        { type: 'blockquote', content: [{ type: 'paragraph', content: [text('ציטוט')] }] },
        { type: 'horizontalRule' },
      ]),
    );
    expect(html).toMatch(/<h3[^>]*class="font-semibold text-center"[^>]*>כותרת משנה<\/h3>/);
    expect(html).toContain('<strong><em>bold</em></strong><br>x');
    expect(html).toMatch(/<p dir="ltr"/);
    expect(html).toMatch(/<ul[^>]*><li><p>פריט<\/p><\/li><\/ul>/);
    expect(html).toMatch(/<ol[^>]*start="3"/);
    expect(html).toMatch(/<blockquote[^>]*><p>ציטוט<\/p><\/blockquote>/);
    expect(html).toContain('<hr');
  });

  it('renders safe links with rel for external targets and drops unsafe ones', async () => {
    const html = await render(
      article([
        {
          type: 'paragraph',
          content: [
            text('external', [{ type: 'link', attrs: { href: 'https://example.com' } }]),
            text('internal', [{ type: 'link', attrs: { href: '/he/about' } }]),
            text('unsafe', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]),
          ],
        },
      ]),
    );
    expect(html).toMatch(
      /<a href="https:\/\/example\.com" rel="noopener noreferrer"[^>]*>external<\/a>/,
    );
    expect(html).toMatch(/<a href="\/he\/about"(?![^>]*rel=)[^>]*>internal<\/a>/);
    expect(html).not.toContain('javascript:');
    expect(html).toContain('unsafe');
  });

  it('never renders media (no delivery yet): no img, no media ids, no object keys', async () => {
    const html = await render(
      article([{ type: 'image', attrs: { mediaId: 'secret-media-id', alt: 'alt' } }], {
        coverImage: { mediaId: 'cover-media-id' },
      }),
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('secret-media-id');
    expect(html).not.toContain('cover-media-id');
  });

  it('renders page sections with their ids and safe actions only', async () => {
    const html = await render({
      schemaVersion: 1,
      title: 'דף הבית',
      seo: {},
      sections: [
        {
          id: 'hero-1',
          type: 'hero',
          heading: 'ערפה דולב',
          subheading: 'משרד עורכי דין',
          image: { mediaId: 'm' },
          action: { label: 'צור קשר', href: '/he/contact' },
        },
        {
          id: 'faq-1',
          type: 'faq',
          heading: 'שאלות',
          items: [
            {
              id: 'q1',
              question: 'שאלה?',
              answer: { type: 'doc', content: [{ type: 'paragraph', content: [text('תשובה')] }] },
            },
          ],
        },
        {
          id: 'cta-1',
          type: 'callToAction',
          heading: 'קריאה',
          action: { label: 'bad', href: 'data:text/html,x' },
        },
      ],
    });
    expect(html).toContain('data-section-id="hero-1"');
    expect(html).toMatch(/<a href="\/he\/contact"[^>]*>צור קשר<\/a>/);
    expect(html).toContain('data-item-id="q1"');
    expect(html).toContain('תשובה');
    expect(html).not.toContain('data:text/html');
    expect(html).not.toContain('<img');
  });

  it('lists the active categories it was given', async () => {
    const html = await render(article([]), [{ id: 'c1', name: 'דיני משפחה' }]);
    expect(html).toMatch(/<ul aria-label="קטגוריות"[^>]*>[\s\S]*דיני משפחה/);
  });
});

describe('BaseLayout with published routes (CMS pages)', () => {
  const layout = (props: Record<string, unknown>) =>
    container.renderToString(BaseLayout, { props, slots: { default: '<p>x</p>' }, partial: false });

  it('uses only the published localized paths for canonical, hreflang, and the switcher', async () => {
    const html = await layout({
      locale: 'he',
      path: '/articles/x',
      routes: { he: '/he/articles/מאמר', en: '/en/articles/article' },
    });
    expect(html).toContain('rel="canonical" href="/he/articles/מאמר"');
    expect(html).toContain('hreflang="en" href="/en/articles/article"');
    expect(html).toContain('hreflang="x-default" href="/he/articles/מאמר"');
    expect(html).toMatch(/<a[^>]*href="\/en\/articles\/article"[^>]*hreflang="en"/);
  });

  it('omits missing translations and falls back to the other locale home in the switcher', async () => {
    const html = await layout({ locale: 'en', path: '/x', routes: { en: '/en/x' } });
    expect(html).toContain('rel="canonical" href="/en/x"');
    expect(html).not.toMatch(/rel="alternate" hreflang="he"/);
    expect(html).not.toContain('hreflang="x-default"');
    expect(html).toMatch(/<a[^>]*href="\/he"[^>]*hreflang="he"/);
  });

  it('renders no canonical for pages without routes (not found) and honours noindex', async () => {
    const html = await layout({ locale: 'he', path: '/not-found', routes: {}, noindex: true });
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('rel="alternate"');
    expect(html).toContain('<meta name="robots" content="noindex">');
  });
});

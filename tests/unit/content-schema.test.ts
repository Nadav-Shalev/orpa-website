import { describe, expect, it } from 'vitest';

import { canonicalJson } from '@/lib/content/canonical-json';
import { isSafeHref, validateRichText, type RichTextDoc } from '@/lib/content/rich-text';
import {
  collectReferences,
  contentLimits,
  emptyContent,
  parseStoredContent,
  publishIssues,
  validateDraftContent,
  type ArticleContent,
  type PageContent,
} from '@/lib/content/schema';
import { CONTENT_SCHEMA_VERSION, upgradeContent } from '@/lib/content/upgrade';

const doc = (...content: RichTextDoc['content']): RichTextDoc => ({ type: 'doc', content });
const paragraph = (text: string): RichTextDoc['content'][number] => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

function article(overrides: Partial<ArticleContent> = {}): ArticleContent {
  return {
    schemaVersion: 1,
    title: 'דיני משפחה — מדריך',
    summary: 'תקציר',
    body: doc(paragraph('טקסט ✅')),
    categoryIds: [],
    seo: {},
    ...overrides,
  };
}

function page(overrides: Partial<PageContent> = {}): PageContent {
  return {
    schemaVersion: 1,
    title: 'אודות',
    seo: {},
    sections: [
      { id: 's1', type: 'hero', heading: 'ערפה דולב' },
      { id: 's2', type: 'richText', body: doc(paragraph('שלום')) },
    ],
    ...overrides,
  };
}

const codes = (result: ReturnType<typeof validateDraftContent>) =>
  result.ok ? [] : result.issues.map((issue) => `${issue.path.join('.')}:${issue.code}`);

describe('draft validation', () => {
  it('accepts the empty content of every type', () => {
    for (const type of ['page', 'article', 'practice_area'] as const) {
      expect(validateDraftContent(type, emptyContent(type)).ok).toBe(true);
    }
  });

  it('accepts complete Hebrew/English content and returns canonical JSON', () => {
    const result = validateDraftContent('article', article());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.json).toBe(canonicalJson(article()));
    expect(JSON.parse(result.json)).toEqual(article());
  });

  it('produces the same canonical JSON regardless of key order', () => {
    const reordered = JSON.parse(
      '{"seo":{},"categoryIds":[],"body":{"content":[],"type":"doc"},"summary":"","title":"","schemaVersion":1}',
    ) as unknown;
    const a = validateDraftContent('article', reordered);
    const b = validateDraftContent('article', emptyContent('article'));
    expect(a.ok && b.ok && a.json === b.json).toBe(true);
  });

  it('rejects unknown keys, wrong versions, wrong types, and other document types', () => {
    expect(codes(validateDraftContent('article', { ...article(), extra: 1 }))).toEqual([
      'extra:unrecognized_key',
    ]);
    expect(validateDraftContent('article', { ...article(), schemaVersion: 2 }).ok).toBe(false);
    expect(validateDraftContent('article', page()).ok).toBe(false);
    expect(validateDraftContent('page', article()).ok).toBe(false);
    expect(validateDraftContent('page', 'not an object').ok).toBe(false);
    expect(validateDraftContent('page', null).ok).toBe(false);
  });

  it('allows empty strings in drafts (autosave of half-written content)', () => {
    expect(validateDraftContent('article', article({ title: '', summary: '' })).ok).toBe(true);
    const draftPage = page({
      sections: [{ id: 'c', type: 'callToAction', heading: '', action: { label: '', href: '' } }],
    });
    expect(validateDraftContent('page', draftPage).ok).toBe(true);
  });

  it('rejects duplicate section ids and duplicate category ids', () => {
    const duplicate = page({
      sections: [
        { id: 'x', type: 'hero', heading: 'a' },
        { id: 'x', type: 'contact' },
      ],
    });
    expect(codes(validateDraftContent('page', duplicate))).toContain('sections.1.id:duplicate_id');
    expect(validateDraftContent('article', article({ categoryIds: ['c1', 'c1'] })).ok).toBe(false);
    expect(
      validateDraftContent(
        'article',
        article({ categoryIds: Array.from({ length: 11 }, (_, i) => `c${i}`) }),
      ).ok,
    ).toBe(false);
  });

  it('rejects unsafe links in actions and rich text', () => {
    const unsafeAction = page({
      sections: [
        {
          id: 'c',
          type: 'callToAction',
          heading: 'x',
          action: { label: 'x', href: 'javascript:alert(1)' },
        },
      ],
    });
    expect(codes(validateDraftContent('page', unsafeAction))).toContain(
      'sections.0.action.href:unsafe_href',
    );
    const unsafeLink = article({
      body: doc({
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'x',
            marks: [{ type: 'link', attrs: { href: 'data:text/html,x' } }],
          },
        ],
      }),
    });
    expect(codes(validateDraftContent('article', unsafeLink))).toContain(
      'body.content.0.content.0.marks.0.attrs.href:unsafe_href',
    );
  });

  it('enforces the size limit on the canonical JSON', () => {
    const big = 'א'.repeat(15_000);
    const huge = article({
      body: doc(...Array.from({ length: 10 }, () => paragraph(big))),
    });
    expect(codes(validateDraftContent('article', huge))).toEqual([':too_big']);
    expect(contentLimits.maxContentBytes).toBe(256 * 1024);
  });
});

describe('rich text allowlist', () => {
  it('accepts the supported nodes and marks', () => {
    const value = doc(
      {
        type: 'heading',
        attrs: { level: 2, dir: 'rtl', textAlign: 'start' },
        content: [{ type: 'text', text: 'כותרת' }],
      },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'bold',
            marks: [{ type: 'bold' }, { type: 'italic' }, { type: 'underline' }],
          },
          { type: 'hardBreak' },
          {
            type: 'text',
            text: 'link',
            marks: [{ type: 'link', attrs: { href: 'https://example.com' } }],
          },
        ],
      },
      { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph('a')] }] },
      {
        type: 'orderedList',
        attrs: { start: 3 },
        content: [{ type: 'listItem', content: [paragraph('b')] }],
      },
      { type: 'blockquote', content: [paragraph('c')] },
      { type: 'horizontalRule' },
      { type: 'image', attrs: { mediaId: 'media-1', alt: 'alt' } },
    );
    expect(validateRichText(value)).toEqual([]);
  });

  it('rejects raw HTML, styles, unknown marks, empty text, bad levels, and deep nesting', () => {
    const issues = (value: unknown) => validateRichText(value).map((issue) => issue.code);
    expect(issues(doc({ type: 'html', content: '<script>' } as never))).toContain('unknown_node');
    expect(issues(doc({ type: 'paragraph', attrs: { style: 'color:red' } } as never))).toContain(
      'unrecognized_key',
    );
    expect(
      issues(
        doc({
          type: 'paragraph',
          content: [{ type: 'text', text: 'x', marks: [{ type: 'highlight' }] }],
        } as never),
      ),
    ).toContain('unknown_mark');
    expect(issues(doc({ type: 'paragraph', content: [{ type: 'text', text: '' }] }))).toContain(
      'invalid_text',
    );
    expect(issues(doc({ type: 'heading', attrs: { level: 1 }, content: [] } as never))).toContain(
      'invalid_value',
    );
    expect(issues({ type: 'doc', content: [], extra: true })).toContain('unrecognized_key');

    let nested: unknown = paragraph('deep');
    for (let i = 0; i < 13; i += 1) nested = { type: 'blockquote', content: [nested] };
    expect(issues(doc(nested as never))).toContain('too_deep');
  });

  it('limits the number of nodes', () => {
    const many = doc(
      ...Array.from({ length: 10_001 }, () => ({ type: 'horizontalRule' as const })),
    );
    expect(validateRichText(many).map((issue) => issue.code)).toContain('too_many_nodes');
  });
});

describe('isSafeHref', () => {
  it('accepts https, http, mailto, tel, and internal CMS paths', () => {
    for (const href of [
      'https://example.com/a?b=1',
      'http://example.com',
      'mailto:office@example.com',
      'tel:+972-3-000-0000',
      '/he/about',
      '/en/articles/x',
    ]) {
      expect(isSafeHref(href), href).toBe(true);
    }
  });

  it('rejects scripts, data, protocol-relative, relative, and malformed links', () => {
    for (const href of [
      'javascript:alert(1)',
      'JAVASCRIPT:alert(1)',
      'data:text/html,x',
      '//evil.example',
      'about',
      '../x',
      '/hello',
      '/he/about/',
      'https://',
      'https://exa mple.com',
      'ftp://example.com',
      '',
      ' https://example.com',
      'https://example.com\n',
    ]) {
      expect(isSafeHref(href), JSON.stringify(href)).toBe(false);
    }
  });
});

describe('publish-level checks', () => {
  it('passes complete content without media', () => {
    expect(publishIssues('article', article())).toEqual([]);
    expect(publishIssues('page', page())).toEqual([]);
  });

  it('requires titles, summaries, bodies, action targets, and FAQ answers', () => {
    const codesOf = (issues: ReturnType<typeof publishIssues>) =>
      issues.map((issue) => `${issue.path.join('.')}:${issue.code}`);
    expect(
      codesOf(publishIssues('article', article({ title: ' ', summary: '', body: doc() }))),
    ).toEqual(['title:required', 'summary:required', 'body:required']);
    const incomplete = page({
      sections: [
        { id: 'c', type: 'callToAction', heading: '', action: { label: '', href: '' } },
        { id: 'f', type: 'faq', items: [{ id: 'q', question: '', answer: doc() }] },
      ],
    });
    expect(codesOf(publishIssues('page', incomplete))).toEqual([
      'sections.0.heading:required',
      'sections.0.action.label:required',
      'sections.0.action.href:required',
      'sections.1.items.0.question:required',
      'sections.1.items.0.answer:required',
    ]);
  });

  it('enforces recommended SEO lengths at publication only', () => {
    const long = article({ seo: { title: 'x'.repeat(71), description: 'y'.repeat(161) } });
    expect(validateDraftContent('article', long).ok).toBe(true);
    expect(publishIssues('article', long).map((issue) => issue.code)).toEqual([
      'too_long',
      'too_long',
    ]);
  });

  it('blocks every media reference while no media delivery exists (ORPA-004 gate)', () => {
    const withMedia = article({
      coverImage: { mediaId: 'm1' },
      seo: { image: { mediaId: 'm2' } },
      body: doc(paragraph('x'), { type: 'image', attrs: { mediaId: 'm3' } }),
    });
    expect(validateDraftContent('article', withMedia).ok).toBe(true);
    const media = publishIssues('article', withMedia).filter(
      (issue) => issue.code === 'media_unavailable',
    );
    expect(media.map((issue) => issue.path.join('.')).sort()).toEqual([
      'body.content.1.attrs.mediaId',
      'coverImage',
      'seo.image',
    ]);
  });

  it('collects category, document, and media references', () => {
    const refs = collectReferences(
      'page',
      page({
        sections: [
          { id: 'p', type: 'practiceAreas', documentIds: ['d1', 'd2'] },
          { id: 'l', type: 'latestArticles', limit: 3, categoryId: 'c1' },
          {
            id: 'i',
            type: 'imageText',
            body: doc(paragraph('x')),
            image: { mediaId: 'm1' },
            imagePosition: 'start',
          },
        ],
      }),
    );
    expect(refs.documents).toEqual([
      { id: 'd1', path: ['sections', 0, 'documentIds', 0] },
      { id: 'd2', path: ['sections', 0, 'documentIds', 1] },
    ]);
    expect(refs.categories).toEqual([{ id: 'c1', path: ['sections', 1, 'categoryId'] }]);
    expect(refs.media.map((ref) => ref.mediaId)).toEqual(['m1']);
    expect(collectReferences('article', article({ categoryIds: ['a', 'b'] })).categories).toEqual([
      { id: 'a', path: ['categoryIds', 0] },
      { id: 'b', path: ['categoryIds', 1] },
    ]);
  });
});

describe('schema versions', () => {
  it('upgrades current content unchanged and refuses unknown versions', () => {
    expect(CONTENT_SCHEMA_VERSION).toBe(1);
    expect(upgradeContent(article())).toEqual({ ok: true, value: article() });
    expect(upgradeContent({ schemaVersion: 99 }).ok).toBe(false);
    expect(upgradeContent({ title: 'no version' }).ok).toBe(false);
    expect(upgradeContent([]).ok).toBe(false);
  });

  it('parses stored JSON through upgrade and validation', () => {
    expect(parseStoredContent('article', canonicalJson(article()))?.content).toEqual(article());
    expect(parseStoredContent('article', '{"title":"legacy","blocks":[]}')).toBeNull();
    expect(parseStoredContent('article', 'not json')).toBeNull();
  });
});

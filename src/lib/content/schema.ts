/**
 * Content model (schema version 1) and its runtime validation — shared by the server and the
 * future editor (no server imports). Stored in `document_locales.draft_json` and
 * `content_revisions.snapshot_json`; the document type selects the schema (it is not repeated in
 * the JSON).
 *
 * Content describes meaning, not components or CSS. Sections and FAQ items carry stable `id`s so
 * inline editing can address them. Two validation levels:
 * - `validateDraftContent` — structure only (empty strings allowed, so half-written content can be
 *   autosaved);
 * - `publishIssues` — what must hold before publication (required fields, SEO lengths, and the
 *   ORPA-004 media gate). Reference checks against the database run on the server.
 */
import { z } from 'astro/zod';

import { byteLength, canonicalJson } from './canonical-json';
import type { DocumentType } from './document-types';
import {
  contentIdPattern,
  hasText,
  isSafeHref,
  richTextMediaRefs,
  validateRichText,
  type ContentIssue,
  type RichTextDoc,
} from './rich-text';
import { CONTENT_SCHEMA_VERSION, upgradeContent } from './upgrade';

export type { ContentIssue } from './rich-text';

export const contentLimits = {
  /** Canonical JSON size of one content object. */
  maxContentBytes: 256 * 1024,
  maxTitle: 200,
  maxSummary: 500,
  maxHeading: 200,
  maxSubheading: 500,
  maxIntro: 1000,
  maxLabel: 100,
  maxPlainBody: 1000,
  maxQuestion: 300,
  maxAlt: 300,
  maxSections: 50,
  maxFaqItems: 50,
  maxCategoryIds: 10,
  maxDocumentRefs: 50,
  /** Draft caps for SEO fields; publication requires the recommended lengths below. */
  maxSeoTitleDraft: 200,
  maxSeoDescriptionDraft: 500,
  seoTitle: 70,
  seoDescription: 160,
} as const;

const id = z.string().regex(contentIdPattern);
const text = (max: number) => z.string().max(max);

/** Empty in drafts; publication requires a value (see `publishIssues`). */
const href = z
  .string()
  .max(2048)
  .refine((value) => value === '' || isSafeHref(value), { message: 'unsafe_href' });

const mediaRef = z.strictObject({ mediaId: id, alt: text(contentLimits.maxAlt).optional() });
const action = z.strictObject({ label: text(contentLimits.maxLabel), href });
const seo = z.strictObject({
  title: text(contentLimits.maxSeoTitleDraft).optional(),
  description: text(contentLimits.maxSeoDescriptionDraft).optional(),
  noindex: z.boolean().optional(),
  image: mediaRef.optional(),
});

const richText = z.custom<RichTextDoc>().superRefine((value, ctx) => {
  for (const issue of validateRichText(value)) {
    ctx.addIssue({ code: 'custom', message: issue.code, path: issue.path });
  }
});

/** Array of ids that must be unique. */
const uniqueIds = (max: number) =>
  z
    .array(id)
    .max(max)
    .refine((ids) => new Set(ids).size === ids.length, { message: 'duplicate_id' });

const heading = text(contentLimits.maxHeading);

const sectionSchema = z.discriminatedUnion('type', [
  z.strictObject({
    id,
    type: z.literal('hero'),
    heading,
    subheading: text(contentLimits.maxSubheading).optional(),
    image: mediaRef.optional(),
    action: action.optional(),
  }),
  z.strictObject({ id, type: z.literal('richText'), heading: heading.optional(), body: richText }),
  z.strictObject({
    id,
    type: z.literal('imageText'),
    heading: heading.optional(),
    body: richText,
    image: mediaRef,
    imagePosition: z.enum(['start', 'end']),
  }),
  z.strictObject({
    id,
    type: z.literal('practiceAreas'),
    heading: heading.optional(),
    intro: text(contentLimits.maxIntro).optional(),
    documentIds: z.union([z.literal('all'), uniqueIds(contentLimits.maxDocumentRefs)]),
  }),
  z.strictObject({
    id,
    type: z.literal('latestArticles'),
    heading: heading.optional(),
    limit: z.number().int().min(1).max(12),
    categoryId: id.optional(),
  }),
  z.strictObject({
    id,
    type: z.literal('faq'),
    heading: heading.optional(),
    items: z
      .array(z.strictObject({ id, question: text(contentLimits.maxQuestion), answer: richText }))
      .max(contentLimits.maxFaqItems),
  }),
  z.strictObject({
    id,
    type: z.literal('callToAction'),
    heading,
    body: text(contentLimits.maxPlainBody).optional(),
    action,
  }),
  z.strictObject({
    id,
    type: z.literal('contact'),
    heading: heading.optional(),
    intro: text(contentLimits.maxIntro).optional(),
  }),
]);

/** Section ids and FAQ item ids must be unique within one content object. */
const sections = z
  .array(sectionSchema)
  .max(contentLimits.maxSections)
  .superRefine((list, ctx) => {
    const seen = new Set<string>();
    list.forEach((section, index) => {
      const ids: [string, (string | number)[]][] = [[section.id, [index, 'id']]];
      if (section.type === 'faq') {
        section.items.forEach((item, itemIndex) =>
          ids.push([item.id, [index, 'items', itemIndex, 'id']]),
        );
      }
      for (const [value, path] of ids) {
        if (seen.has(value)) ctx.addIssue({ code: 'custom', message: 'duplicate_id', path });
        seen.add(value);
      }
    });
  });

const schemaVersion = z.literal(CONTENT_SCHEMA_VERSION);

export const pageContentSchema = z.strictObject({
  schemaVersion,
  title: text(contentLimits.maxTitle),
  seo,
  sections,
});

export const articleContentSchema = z.strictObject({
  schemaVersion,
  title: text(contentLimits.maxTitle),
  summary: text(contentLimits.maxSummary),
  coverImage: mediaRef.optional(),
  body: richText,
  /** Category assignments are versioned with the locale and become public only on publish. */
  categoryIds: uniqueIds(contentLimits.maxCategoryIds),
  seo,
});

export const practiceAreaContentSchema = z.strictObject({
  schemaVersion,
  title: text(contentLimits.maxTitle),
  summary: text(contentLimits.maxSummary),
  icon: mediaRef.optional(),
  body: richText,
  sections: sections.optional(),
  seo,
});

export type MediaRef = z.infer<typeof mediaRef>;
export type ContentAction = z.infer<typeof action>;
export type Seo = z.infer<typeof seo>;
export type Section = z.infer<typeof sectionSchema>;
export type PageContent = z.infer<typeof pageContentSchema>;
export type ArticleContent = z.infer<typeof articleContentSchema>;
export type PracticeAreaContent = z.infer<typeof practiceAreaContentSchema>;

export interface ContentByType {
  page: PageContent;
  article: ArticleContent;
  practice_area: PracticeAreaContent;
}
export type Content = ContentByType[DocumentType];

const schemas = {
  page: pageContentSchema,
  article: articleContentSchema,
  practice_area: practiceAreaContentSchema,
} as const;

const emptyDoc = (): RichTextDoc => ({ type: 'doc', content: [] });

/** The initial draft of a new locale. */
export function emptyContent<T extends DocumentType>(type: T): ContentByType[T] {
  const contents: ContentByType = {
    page: { schemaVersion: CONTENT_SCHEMA_VERSION, title: '', seo: {}, sections: [] },
    article: {
      schemaVersion: CONTENT_SCHEMA_VERSION,
      title: '',
      summary: '',
      body: emptyDoc(),
      categoryIds: [],
      seo: {},
    },
    practice_area: {
      schemaVersion: CONTENT_SCHEMA_VERSION,
      title: '',
      summary: '',
      body: emptyDoc(),
      seo: {},
    },
  };
  return contents[type];
}

/** Zod issues as content issues: locations and stable codes only (never input values). */
export function zodIssues(error: z.ZodError): ContentIssue[] {
  const issues: ContentIssue[] = [];
  for (const issue of error.issues) {
    const path = issue.path.map((part) => (typeof part === 'number' ? part : String(part)));
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) issues.push({ path: [...path, key], code: 'unrecognized_key' });
    } else if (issue.code === 'custom') {
      issues.push({ path, code: issue.message });
    } else {
      issues.push({ path, code: issue.code });
    }
    if (issues.length >= 50) break;
  }
  return issues;
}

export type DraftValidation<T extends DocumentType = DocumentType> =
  { ok: true; content: ContentByType[T]; json: string } | { ok: false; issues: ContentIssue[] };

/**
 * Structural validation for drafts. On success returns the content and its canonical JSON (the
 * exact text to store).
 */
export function validateDraftContent<T extends DocumentType>(
  type: T,
  value: unknown,
): DraftValidation<T> {
  const result = schemas[type].safeParse(value);
  if (!result.success) return { ok: false, issues: zodIssues(result.error) };
  const json = canonicalJson(result.data);
  if (byteLength(json) > contentLimits.maxContentBytes) {
    return { ok: false, issues: [{ path: [], code: 'too_big' }] };
  }
  return { ok: true, content: result.data as ContentByType[T], json };
}

/**
 * Reads stored content (JSON text from D1): parse → upgrade to the current schema version →
 * validate. Returns `null` if the stored text cannot be used (never expected for content written
 * by the engine; legacy development rows may fail).
 */
export function parseStoredContent<T extends DocumentType>(
  type: T,
  json: string,
): { content: ContentByType[T]; json: string } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const upgraded = upgradeContent(parsed);
  if (!upgraded.ok) return null;
  const validated = validateDraftContent(type, upgraded.value);
  return validated.ok ? { content: validated.content, json: validated.json } : null;
}

type ContentPath = (string | number)[];

export interface ContentReferences {
  /** Every media reference with its location (all are blocked at publish in ORPA-004). */
  media: { mediaId: string; path: ContentPath }[];
  /** Category ids (article assignments, `latestArticles` filters) with their locations. */
  categories: { id: string; path: ContentPath }[];
  /** Practice-area documents referenced by sections, with their locations. */
  documents: { id: string; path: ContentPath }[];
}

function sectionReferences(list: readonly Section[], base: (string | number)[]): ContentReferences {
  const refs: ContentReferences = { media: [], categories: [], documents: [] };
  list.forEach((section, index) => {
    const path = [...base, index];
    switch (section.type) {
      case 'hero':
        if (section.image)
          refs.media.push({ mediaId: section.image.mediaId, path: [...path, 'image'] });
        break;
      case 'imageText':
        refs.media.push({ mediaId: section.image.mediaId, path: [...path, 'image'] });
        for (const ref of richTextMediaRefs(section.body)) {
          refs.media.push({ mediaId: ref.mediaId, path: [...path, 'body', ...ref.path] });
        }
        break;
      case 'richText':
        for (const ref of richTextMediaRefs(section.body)) {
          refs.media.push({ mediaId: ref.mediaId, path: [...path, 'body', ...ref.path] });
        }
        break;
      case 'faq':
        section.items.forEach((item, itemIndex) => {
          for (const ref of richTextMediaRefs(item.answer)) {
            refs.media.push({
              mediaId: ref.mediaId,
              path: [...path, 'items', itemIndex, 'answer', ...ref.path],
            });
          }
        });
        break;
      case 'practiceAreas':
        if (section.documentIds !== 'all') {
          section.documentIds.forEach((id, idIndex) =>
            refs.documents.push({ id, path: [...path, 'documentIds', idIndex] }),
          );
        }
        break;
      case 'latestArticles':
        if (section.categoryId) {
          refs.categories.push({ id: section.categoryId, path: [...path, 'categoryId'] });
        }
        break;
      case 'callToAction':
      case 'contact':
        break;
    }
  });
  return refs;
}

/** All references made by a content object (media, categories, documents). */
export function collectReferences(type: DocumentType, content: Content): ContentReferences {
  const refs: ContentReferences = { media: [], categories: [], documents: [] };
  const merge = (other: ContentReferences) => {
    refs.media.push(...other.media);
    refs.categories.push(...other.categories);
    refs.documents.push(...other.documents);
  };
  if (content.seo.image)
    refs.media.push({ mediaId: content.seo.image.mediaId, path: ['seo', 'image'] });
  if (type === 'page') {
    merge(sectionReferences((content as PageContent).sections, ['sections']));
  } else {
    const typed = content as ArticleContent | PracticeAreaContent;
    for (const ref of richTextMediaRefs(typed.body)) {
      refs.media.push({ mediaId: ref.mediaId, path: ['body', ...ref.path] });
    }
    if (type === 'article') {
      const article = content as ArticleContent;
      if (article.coverImage)
        refs.media.push({ mediaId: article.coverImage.mediaId, path: ['coverImage'] });
      article.categoryIds.forEach((id, index) =>
        refs.categories.push({ id, path: ['categoryIds', index] }),
      );
    } else {
      const area = content as PracticeAreaContent;
      if (area.icon) refs.media.push({ mediaId: area.icon.mediaId, path: ['icon'] });
      if (area.sections) merge(sectionReferences(area.sections, ['sections']));
    }
  }
  return refs;
}

function sectionPublishIssues(list: readonly Section[], base: (string | number)[]): ContentIssue[] {
  const issues: ContentIssue[] = [];
  const required = (value: string | undefined, path: (string | number)[]) => {
    if (!value || value.trim() === '') issues.push({ path, code: 'required' });
  };
  list.forEach((section, index) => {
    const path = [...base, index];
    switch (section.type) {
      case 'hero':
        required(section.heading, [...path, 'heading']);
        if (section.action) {
          required(section.action.label, [...path, 'action', 'label']);
          required(section.action.href, [...path, 'action', 'href']);
        }
        break;
      case 'callToAction':
        required(section.heading, [...path, 'heading']);
        required(section.action.label, [...path, 'action', 'label']);
        required(section.action.href, [...path, 'action', 'href']);
        break;
      case 'faq':
        section.items.forEach((item, itemIndex) => {
          required(item.question, [...path, 'items', itemIndex, 'question']);
          if (!hasText(item.answer)) {
            issues.push({ path: [...path, 'items', itemIndex, 'answer'], code: 'required' });
          }
        });
        break;
      case 'richText':
      case 'imageText':
        if (!hasText(section.body)) issues.push({ path: [...path, 'body'], code: 'required' });
        break;
      case 'practiceAreas':
      case 'latestArticles':
      case 'contact':
        break;
    }
  });
  return issues;
}

/**
 * Publish-level checks that need no database: required fields, recommended SEO lengths, and the
 * ORPA-004 media gate — no media delivery exists yet, so **every** media reference blocks
 * publication (`media_unavailable`), even when its `media_assets` row exists.
 */
export function publishIssues(type: DocumentType, content: Content): ContentIssue[] {
  const issues: ContentIssue[] = [];
  if (content.title.trim() === '') issues.push({ path: ['title'], code: 'required' });
  if ((content.seo.title?.length ?? 0) > contentLimits.seoTitle) {
    issues.push({ path: ['seo', 'title'], code: 'too_long' });
  }
  if ((content.seo.description?.length ?? 0) > contentLimits.seoDescription) {
    issues.push({ path: ['seo', 'description'], code: 'too_long' });
  }
  if (type === 'page') {
    issues.push(...sectionPublishIssues((content as PageContent).sections, ['sections']));
  } else {
    const typed = content as ArticleContent | PracticeAreaContent;
    if (typed.summary.trim() === '') issues.push({ path: ['summary'], code: 'required' });
    if (type === 'article' && !hasText(typed.body)) {
      issues.push({ path: ['body'], code: 'required' });
    }
    const area = content as PracticeAreaContent;
    if (type === 'practice_area' && area.sections) {
      issues.push(...sectionPublishIssues(area.sections, ['sections']));
    }
  }
  for (const ref of collectReferences(type, content).media) {
    issues.push({ path: ref.path, code: 'media_unavailable' });
  }
  return issues;
}

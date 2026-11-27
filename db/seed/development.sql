-- DEVELOPMENT-ONLY DATASET (ORPA-002, content model updated in ORPA-004)
--
-- Fake, harmless sample data for exercising the schema locally. No real client data, no Wix
-- content, no real contact details. Never load this into a remote database.
--
-- Load into a fresh LOCAL database with:  npm run db:reset:local
-- (plain INSERTs on purpose: loading it twice fails loudly instead of silently skipping rows)
--
-- Content JSON follows schema version 1 (src/lib/content/schema.ts) in canonical form (sorted
-- keys), exactly as the content engine stores it.

-- Documents: a page, an article, and an archived practice area.
INSERT INTO documents (id, type, archived_at, archived_by) VALUES
  ('dev-doc-about', 'page', NULL, NULL),
  ('dev-doc-article', 'article', NULL, NULL),
  ('dev-doc-practice', 'practice_area', '2026-11-20T09:00:00.000Z', 'dev-user-admin');

-- About page, Hebrew original: a manual checkpoint and a published revision. (/he/about is still
-- served by the prerendered placeholder page; this row demonstrates the CMS side of the ORPA-005
-- cutover.)
INSERT INTO document_locales
  (id, document_id, locale, route_path, draft_json, draft_version, draft_saved_at, draft_saved_by)
VALUES
  ('dev-loc-about-he', 'dev-doc-about', 'he', '/he/about',
   '{"schemaVersion":1,"sections":[{"body":{"content":[{"content":[{"text":"תוכן לדוגמה בלבד.","type":"text"}],"type":"paragraph"}],"type":"doc"},"id":"dev-sec-about-1","type":"richText"}],"seo":{},"title":"אודות (דוגמה)"}',
   2, '2026-11-20T08:00:00.000Z', 'dev-user-editor');

INSERT INTO content_revisions
  (id, document_locale_id, revision_number, revision_type, checkpoint_reason, snapshot_json,
   draft_version, created_by)
VALUES
  ('dev-rev-about-he-1', 'dev-loc-about-he', 1, 'checkpoint', 'manual',
   '{"schemaVersion":1,"sections":[],"seo":{},"title":"אודות (טיוטה)"}', 1, 'dev-user-editor'),
  ('dev-rev-about-he-2', 'dev-loc-about-he', 2, 'published', NULL,
   '{"schemaVersion":1,"sections":[{"body":{"content":[{"content":[{"text":"תוכן לדוגמה בלבד.","type":"text"}],"type":"paragraph"}],"type":"doc"},"id":"dev-sec-about-1","type":"richText"}],"seo":{},"title":"אודות (דוגמה)"}',
   2, 'dev-user-editor');

UPDATE document_locales SET published_revision_id = 'dev-rev-about-he-2'
 WHERE id = 'dev-loc-about-he';

-- About page, English: a translation of the published Hebrew revision, approved at draft version 1
-- against that revision, and published with that provenance (so it is fresh).
INSERT INTO document_locales
  (id, document_id, locale, route_path, draft_json, draft_version, draft_saved_at, draft_saved_by,
   translation_status, translation_source_locale_id, translation_source_revision_id,
   translation_approved_draft_version, translation_approved_source_revision_id,
   translation_approved_at, translation_approved_by)
VALUES
  ('dev-loc-about-en', 'dev-doc-about', 'en', '/en/about',
   '{"schemaVersion":1,"sections":[{"body":{"content":[{"content":[{"text":"Sample content only.","type":"text"}],"type":"paragraph"}],"type":"doc"},"id":"dev-sec-about-1","type":"richText"}],"seo":{},"title":"About (sample)"}',
   1, '2026-11-20T08:30:00.000Z', 'dev-user-editor',
   'approved', 'dev-loc-about-he', 'dev-rev-about-he-2',
   1, 'dev-rev-about-he-2', '2026-11-20T08:40:00.000Z', 'dev-user-editor');

INSERT INTO content_revisions
  (id, document_locale_id, revision_number, revision_type, snapshot_json, draft_version,
   translation_source_revision_id, created_by)
VALUES
  ('dev-rev-about-en-1', 'dev-loc-about-en', 1, 'published',
   '{"schemaVersion":1,"sections":[{"body":{"content":[{"content":[{"text":"Sample content only.","type":"text"}],"type":"paragraph"}],"type":"doc"},"id":"dev-sec-about-1","type":"richText"}],"seo":{},"title":"About (sample)"}',
   1, 'dev-rev-about-he-2', 'dev-user-editor');

UPDATE document_locales SET published_revision_id = 'dev-rev-about-en-1'
 WHERE id = 'dev-loc-about-en';

-- Article, Hebrew: published at draft version 2 (in the sample category), with a newer
-- unpublished draft (version 3).
INSERT INTO document_locales (id, document_id, locale, route_path, draft_json, draft_version) VALUES
  ('dev-loc-article-he', 'dev-doc-article', 'he', '/he/articles/sample-article',
   '{"body":{"content":[{"content":[{"text":"גוף המאמר לדוגמה.","type":"text"}],"type":"paragraph"}],"type":"doc"},"categoryIds":["dev-cat-sample"],"schemaVersion":1,"seo":{},"summary":"תקציר לדוגמה (עודכן).","title":"מאמר לדוגמה"}',
   3);

INSERT INTO content_revisions
  (id, document_locale_id, revision_number, revision_type, checkpoint_reason, snapshot_json,
   draft_version)
VALUES
  ('dev-rev-article-he-1', 'dev-loc-article-he', 1, 'checkpoint', 'auto',
   '{"body":{"content":[],"type":"doc"},"categoryIds":[],"schemaVersion":1,"seo":{},"summary":"","title":"מאמר לדוגמה"}',
   1),
  ('dev-rev-article-he-2', 'dev-loc-article-he', 2, 'published', NULL,
   '{"body":{"content":[{"content":[{"text":"גוף המאמר לדוגמה.","type":"text"}],"type":"paragraph"}],"type":"doc"},"categoryIds":["dev-cat-sample"],"schemaVersion":1,"seo":{},"summary":"תקציר לדוגמה.","title":"מאמר לדוגמה"}',
   2);

UPDATE document_locales SET published_revision_id = 'dev-rev-article-he-2'
 WHERE id = 'dev-loc-article-he';

-- Article, English: a translation of the published Hebrew revision whose review is still
-- required (stored status 'ai_draft'); not published.
INSERT INTO document_locales
  (id, document_id, locale, route_path, draft_json, draft_version, translation_status,
   translation_source_locale_id, translation_source_revision_id)
VALUES
  ('dev-loc-article-en', 'dev-doc-article', 'en', '/en/articles/sample-article',
   '{"body":{"content":[{"content":[{"text":"Sample article body.","type":"text"}],"type":"paragraph"}],"type":"doc"},"categoryIds":["dev-cat-sample"],"schemaVersion":1,"seo":{},"summary":"Sample summary.","title":"Sample article"}',
   1, 'ai_draft', 'dev-loc-article-he', 'dev-rev-article-he-2');

-- Archived practice area (Hebrew only, never published).
INSERT INTO document_locales (id, document_id, locale, route_path, draft_json, draft_version) VALUES
  ('dev-loc-practice-he', 'dev-doc-practice', 'he', '/he/practice-areas/sample',
   '{"body":{"content":[],"type":"doc"},"schemaVersion":1,"seo":{},"summary":"","title":"תחום עיסוק לדוגמה"}',
   1);

-- Category definitions. Article assignments live in each locale's content (`categoryIds`);
-- the deprecated document_categories table is not used (ORPA-004).
INSERT INTO categories (id, slug_he, slug_en, name_he, name_en, sort_order) VALUES
  ('dev-cat-sample', 'דוגמה', 'sample', 'קטגוריה לדוגמה', 'Sample category', 1);

INSERT INTO media_assets
  (id, object_key, mime_type, original_filename, size_bytes, width, height, alt_text_he,
   alt_text_en, uploaded_by)
VALUES
  ('dev-media-sample', 'dev/sample-image.png', 'image/png', 'sample-image.png', 12345, 800, 600,
   'תמונה לדוגמה', 'Sample image', 'dev-user-editor');

INSERT INTO site_settings (key, value_json, updated_by) VALUES
  ('contact',
   '{"email":"office@example.com","phone":"+972-00-000-0000","address":{"he":"כתובת לדוגמה","en":"Sample address"}}',
   'dev-user-admin'),
  ('social_links',
   '{"facebook":"https://example.com/facebook","linkedin":"https://example.com/linkedin"}',
   'dev-user-admin');

INSERT INTO audit_events (id, actor_id, action, entity_type, entity_id, metadata_json) VALUES
  ('dev-audit-1', 'dev-user-editor', 'document.publish', 'document_locale', 'dev-loc-about-he',
   '{"revision_id":"dev-rev-about-he-2"}'),
  ('dev-audit-2', 'dev-user-admin', 'document.archive', 'document', 'dev-doc-practice',
   '{"liveRevisions":{}}');

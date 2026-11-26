-- DEVELOPMENT-ONLY DATASET (ORPA-002)
--
-- Fake, harmless sample data for exercising the schema locally. No real client data, no Wix
-- content, no real contact details. Never load this into a remote database.
--
-- Load into a fresh LOCAL database with:  npm run db:reset:local
-- (plain INSERTs on purpose: loading it twice fails loudly instead of silently skipping rows)

-- Documents: a page, an article, and an archived practice area.
INSERT INTO documents (id, type, archived_at, archived_by) VALUES
  ('dev-doc-about', 'page', NULL, NULL),
  ('dev-doc-article', 'article', NULL, NULL),
  ('dev-doc-practice', 'practice_area', '2026-11-20T09:00:00.000Z', 'dev-user-admin');

-- About page, Hebrew original: a recovery checkpoint and a published revision.
INSERT INTO document_locales (id, document_id, locale, route_path, draft_json, draft_version) VALUES
  ('dev-loc-about-he', 'dev-doc-about', 'he', '/he/about',
   '{"title":"אודות (דוגמה)","blocks":[{"type":"paragraph","text":"תוכן לדוגמה בלבד."}]}', 2);

INSERT INTO content_revisions
  (id, document_locale_id, revision_number, revision_type, snapshot_json, draft_version, created_by)
VALUES
  ('dev-rev-about-he-1', 'dev-loc-about-he', 1, 'checkpoint',
   '{"title":"אודות (טיוטה)","blocks":[]}', 1, 'dev-user-editor'),
  ('dev-rev-about-he-2', 'dev-loc-about-he', 2, 'published',
   '{"title":"אודות (דוגמה)","blocks":[{"type":"paragraph","text":"תוכן לדוגמה בלבד."}]}', 2,
   'dev-user-editor');

UPDATE document_locales SET published_revision_id = 'dev-rev-about-he-2'
 WHERE id = 'dev-loc-about-he';

-- About page, English: an approved translation of the published Hebrew revision, published.
INSERT INTO document_locales
  (id, document_id, locale, route_path, draft_json, draft_version, translation_status,
   translation_source_locale_id, translation_source_revision_id)
VALUES
  ('dev-loc-about-en', 'dev-doc-about', 'en', '/en/about',
   '{"title":"About (sample)","blocks":[{"type":"paragraph","text":"Sample content only."}]}', 1,
   'approved', 'dev-loc-about-he', 'dev-rev-about-he-2');

INSERT INTO content_revisions
  (id, document_locale_id, revision_number, revision_type, snapshot_json, draft_version, created_by)
VALUES
  ('dev-rev-about-en-1', 'dev-loc-about-en', 1, 'published',
   '{"title":"About (sample)","blocks":[{"type":"paragraph","text":"Sample content only."}]}', 1,
   'dev-user-editor');

UPDATE document_locales SET published_revision_id = 'dev-rev-about-en-1'
 WHERE id = 'dev-loc-about-en';

-- Article: unpublished Hebrew draft with one checkpoint, and an English AI draft awaiting review
-- (shown as outdated by translation_freshness because the Hebrew source is not published yet).
INSERT INTO document_locales (id, document_id, locale, route_path, draft_json, draft_version) VALUES
  ('dev-loc-article-he', 'dev-doc-article', 'he', '/he/articles/sample-article',
   '{"title":"מאמר לדוגמה","summary":"תקציר לדוגמה.","blocks":[]}', 3);

INSERT INTO content_revisions
  (id, document_locale_id, revision_number, revision_type, snapshot_json, draft_version)
VALUES
  ('dev-rev-article-he-1', 'dev-loc-article-he', 1, 'checkpoint',
   '{"title":"מאמר לדוגמה","summary":"תקציר לדוגמה.","blocks":[]}', 3);

INSERT INTO document_locales
  (id, document_id, locale, route_path, draft_json, draft_version, translation_status,
   translation_source_locale_id, translation_source_revision_id)
VALUES
  ('dev-loc-article-en', 'dev-doc-article', 'en', '/en/articles/sample-article',
   '{"title":"Sample article","summary":"Sample summary.","blocks":[]}', 1,
   'ai_draft', 'dev-loc-article-he', 'dev-rev-article-he-1');

-- Archived practice area (Hebrew only, never published).
INSERT INTO document_locales (id, document_id, locale, route_path, draft_json) VALUES
  ('dev-loc-practice-he', 'dev-doc-practice', 'he', '/he/practice-areas/sample',
   '{"title":"תחום עיסוק לדוגמה"}');

INSERT INTO categories (id, slug_he, slug_en, name_he, name_en, sort_order) VALUES
  ('dev-cat-sample', 'דוגמה', 'sample', 'קטגוריה לדוגמה', 'Sample category', 1);

INSERT INTO document_categories (document_id, category_id) VALUES
  ('dev-doc-article', 'dev-cat-sample');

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
  ('dev-audit-2', 'dev-user-admin', 'document.archive', 'document', 'dev-doc-practice', '{}');

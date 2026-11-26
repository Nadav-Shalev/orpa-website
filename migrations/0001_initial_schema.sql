-- Migration 0001 — initial schema (ORPA-002). Reference: docs/DATABASE.md
--
-- Conventions:
--   * STRICT tables. TEXT primary keys hold application-generated UUIDs (crypto.randomUUID()).
--   * Timestamps are UTC ISO-8601 strings with milliseconds (2026-11-26T10:15:30.123Z), the same
--     format as JavaScript's Date#toISOString(). Defaults use strftime(..., 'now'), which is UTC.
--   * Foreign keys use ON DELETE RESTRICT. Nothing cascades; history is never deleted implicitly.
--   * JSON columns must hold a JSON object (json_valid + json_type checks).
--   * Actor columns (archived_by, created_by, ...) are plain TEXT without a foreign key until
--     authentication (Better Auth, ORPA-003) introduces its own user table.
--   * Migrations are append-only: never edit this file once it has been applied anywhere; add a
--     new numbered migration instead. No destructive changes without owner approval.

-- A page, article, or practice area. Locale-independent identity; soft delete only.
CREATE TABLE documents (
  id TEXT PRIMARY KEY NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('page', 'article', 'practice_area')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  -- Archiving sets these; restoring clears them. Rows are never hard-deleted.
  archived_at TEXT,
  archived_by TEXT,
  CHECK (archived_by IS NULL OR archived_at IS NOT NULL)
) STRICT;

CREATE INDEX documents_type_archived_idx ON documents (type, archived_at);

-- One localized version of a document, with its own draft and its own publication state.
CREATE TABLE document_locales (
  id TEXT PRIMARY KEY NOT NULL,
  document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE RESTRICT,
  locale TEXT NOT NULL CHECK (locale IN ('he', 'en')),
  -- Canonical public path including the locale prefix: '/he', '/he/about',
  -- '/en/articles/example'. Stored decoded (Unicode), no trailing slash, no query or fragment.
  -- Stays reserved while the document is archived, so restoring can never collide.
  route_path TEXT NOT NULL UNIQUE,
  -- Working copy (autosave target).
  draft_json TEXT NOT NULL DEFAULT '{}',
  -- Incremented on every draft save; enables optimistic concurrency (compare-and-increment).
  draft_version INTEGER NOT NULL DEFAULT 0 CHECK (draft_version >= 0),
  -- Live version for this locale (NULL = unpublished). Must be a 'published' revision of this
  -- same locale (composite foreign key below + trigger).
  published_revision_id TEXT,
  -- 'original'  = authored in this locale (not a translation);
  -- 'ai_draft'  = machine translation awaiting human review;
  -- 'approved'  = translation approved by a human.
  translation_status TEXT NOT NULL DEFAULT 'original'
    CHECK (translation_status IN ('original', 'ai_draft', 'approved')),
  -- For translations: the source locale row of the same document, and the immutable source
  -- revision the translation was made from. Freshness is computed by the translation_freshness
  -- view against the source's current *published* revision, never against its draft.
  translation_source_locale_id TEXT,
  translation_source_revision_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (document_id, locale),
  -- Target of the same-document foreign key for translation sources.
  UNIQUE (document_id, id),
  CHECK (json_valid(draft_json) AND json_type(draft_json) = 'object'),
  -- Locale boundary: exactly '/<locale>' or '/<locale>/...'. Exact, case-sensitive comparison
  -- (LIKE '/he%' would wrongly accept '/hello').
  CHECK (
    route_path = '/' || locale
    OR substr(route_path, 1, length(locale) + 2) = '/' || locale || '/'
  ),
  -- Canonical form: no trailing slash, no empty segment, no whitespace, query, or fragment.
  CHECK (substr(route_path, -1) <> '/'),
  CHECK (
    instr(route_path, '//') = 0
    AND instr(route_path, ' ') = 0
    AND instr(route_path, '?') = 0
    AND instr(route_path, '#') = 0
  ),
  CHECK (
    (
      translation_status = 'original'
      AND translation_source_locale_id IS NULL
      AND translation_source_revision_id IS NULL
    )
    OR (
      translation_status <> 'original'
      AND translation_source_locale_id IS NOT NULL
      AND translation_source_revision_id IS NOT NULL
      AND translation_source_locale_id <> id
    )
  ),
  FOREIGN KEY (id, published_revision_id)
    REFERENCES content_revisions (document_locale_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (document_id, translation_source_locale_id)
    REFERENCES document_locales (document_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (translation_source_locale_id, translation_source_revision_id)
    REFERENCES content_revisions (document_locale_id, id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX document_locales_locale_published_idx
  ON document_locales (locale, published_revision_id);
CREATE INDEX document_locales_translation_source_idx
  ON document_locales (translation_source_locale_id);

-- Immutable snapshots of a localized document: periodic recovery checkpoints and every
-- published version. Restoring copies a snapshot into the draft and records a new checkpoint
-- with restored_from_revision_id; existing revisions are never changed.
CREATE TABLE content_revisions (
  id TEXT PRIMARY KEY NOT NULL,
  document_locale_id TEXT NOT NULL REFERENCES document_locales (id) ON DELETE RESTRICT,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  revision_type TEXT NOT NULL CHECK (revision_type IN ('checkpoint', 'published')),
  snapshot_json TEXT NOT NULL,
  -- The locale's draft_version at the moment the snapshot was taken.
  draft_version INTEGER NOT NULL CHECK (draft_version >= 0),
  restored_from_revision_id TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (document_locale_id, revision_number),
  -- Target of the composite foreign keys that tie a revision to its locale.
  UNIQUE (document_locale_id, id),
  CHECK (json_valid(snapshot_json) AND json_type(snapshot_json) = 'object'),
  CHECK (restored_from_revision_id IS NULL OR restored_from_revision_id <> id),
  -- A restore source must be a revision of the same locale.
  FOREIGN KEY (document_locale_id, restored_from_revision_id)
    REFERENCES content_revisions (document_locale_id, id) ON DELETE RESTRICT
) STRICT;

CREATE INDEX content_revisions_locale_type_created_idx
  ON content_revisions (document_locale_id, revision_type, created_at);

CREATE TRIGGER content_revisions_immutable
BEFORE UPDATE ON content_revisions
BEGIN
  SELECT RAISE(ABORT, 'content_revisions rows are immutable');
END;

-- Old checkpoints may be pruned later (unless referenced); published revisions never.
CREATE TRIGGER content_revisions_keep_published
BEFORE DELETE ON content_revisions
WHEN OLD.revision_type = 'published'
BEGIN
  SELECT RAISE(ABORT, 'published revisions cannot be deleted');
END;

-- The composite foreign key guarantees the same locale; this guarantees the revision type.
-- (No INSERT variant is needed: a new locale row cannot already own revisions.)
CREATE TRIGGER document_locales_publish_requires_published_revision
BEFORE UPDATE OF published_revision_id ON document_locales
WHEN NEW.published_revision_id IS NOT NULL
  AND (SELECT revision_type FROM content_revisions WHERE id = NEW.published_revision_id)
    IS NOT 'published'
BEGIN
  SELECT RAISE(ABORT, 'published_revision_id must reference a published revision');
END;

-- One row per translated locale. is_outdated = 1 when the source locale's current published
-- revision is not the revision the translation was made from (including when the source has
-- nothing published). Source draft edits and checkpoints never change it. Read-only: nothing
-- updates or publishes a translation automatically.
CREATE VIEW translation_freshness AS
SELECT
  t.id AS document_locale_id,
  t.document_id,
  t.locale,
  t.translation_status,
  t.translation_source_locale_id,
  t.translation_source_revision_id,
  s.published_revision_id AS source_published_revision_id,
  CASE
    WHEN s.published_revision_id IS t.translation_source_revision_id THEN 0
    ELSE 1
  END AS is_outdated
FROM document_locales AS t
JOIN document_locales AS s ON s.id = t.translation_source_locale_id
WHERE t.translation_status <> 'original';

-- Metadata for media files that will be stored in Cloudflare R2 (integration in ORPA-004).
CREATE TABLE media_assets (
  id TEXT PRIMARY KEY NOT NULL,
  object_key TEXT NOT NULL UNIQUE CHECK (object_key <> '' AND substr(object_key, 1, 1) <> '/'),
  mime_type TEXT NOT NULL CHECK (instr(mime_type, '/') > 1),
  original_filename TEXT NOT NULL CHECK (original_filename <> ''),
  size_bytes INTEGER NOT NULL CHECK (size_bytes >= 0),
  width INTEGER CHECK (width IS NULL OR width > 0),
  height INTEGER CHECK (height IS NULL OR height > 0),
  alt_text_he TEXT NOT NULL DEFAULT '',
  alt_text_en TEXT NOT NULL DEFAULT '',
  uploaded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  uploaded_by TEXT
) STRICT;

CREATE INDEX media_assets_uploaded_idx ON media_assets (uploaded_at);

-- Article categories with Hebrew and English labels and URL slugs.
CREATE TABLE categories (
  id TEXT PRIMARY KEY NOT NULL,
  slug_he TEXT NOT NULL UNIQUE CHECK (slug_he <> '' AND instr(slug_he, '/') = 0),
  slug_en TEXT NOT NULL UNIQUE CHECK (slug_en <> '' AND instr(slug_en, '/') = 0),
  name_he TEXT NOT NULL CHECK (trim(name_he) <> ''),
  name_en TEXT NOT NULL CHECK (trim(name_en) <> ''),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  archived_at TEXT
) STRICT;

CREATE TABLE document_categories (
  document_id TEXT NOT NULL REFERENCES documents (id) ON DELETE RESTRICT,
  category_id TEXT NOT NULL REFERENCES categories (id) ON DELETE RESTRICT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (document_id, category_id)
) STRICT;

CREATE INDEX document_categories_category_idx ON document_categories (category_id);

-- Editable site configuration (contact details, social links, ...). One JSON object per key;
-- the shape of each key is validated in server code. Keys are not a fixed list so new settings
-- never require a table rebuild.
CREATE TABLE site_settings (
  key TEXT PRIMARY KEY NOT NULL CHECK (key GLOB '[a-z]*' AND key NOT GLOB '*[^a-z0-9_]*'),
  value_json TEXT NOT NULL CHECK (json_valid(value_json) AND json_type(value_json) = 'object'),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT
) STRICT;

-- Append-only administrative audit trail (publish, archive, restore, ...).
CREATE TABLE audit_events (
  id TEXT PRIMARY KEY NOT NULL,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  actor_id TEXT,
  -- Dotted lowercase verb, e.g. 'document.publish', 'document.archive', 'document.restore'.
  action TEXT NOT NULL CHECK (action GLOB '[a-z]*' AND action NOT GLOB '*[^a-z0-9_.]*'),
  entity_type TEXT NOT NULL CHECK (entity_type GLOB '[a-z]*' AND entity_type NOT GLOB '*[^a-z_]*'),
  entity_id TEXT NOT NULL CHECK (entity_id <> ''),
  metadata_json TEXT NOT NULL DEFAULT '{}'
    CHECK (json_valid(metadata_json) AND json_type(metadata_json) = 'object')
) STRICT;

CREATE INDEX audit_events_entity_idx ON audit_events (entity_type, entity_id, occurred_at);
CREATE INDEX audit_events_occurred_idx ON audit_events (occurred_at);

CREATE TRIGGER audit_events_no_update
BEFORE UPDATE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events are append-only');
END;

CREATE TRIGGER audit_events_no_delete
BEFORE DELETE ON audit_events
BEGIN
  SELECT RAISE(ABORT, 'audit_events are append-only');
END;

-- Migration 0003 — content engine (ORPA-004). Reference: docs/DATABASE.md, docs/ORPA-004_PLAN.md
--
-- Additive only: new nullable columns, triggers, views, and indexes. No table rebuild, no drop
-- (0001 and 0002 are unchanged; the 0001 view translation_freshness is kept as is).
-- Conventions as in 0001 (STRICT tables, UTC ISO-8601 text timestamps, ON DELETE RESTRICT, actor
-- columns are soft references to users.id without a foreign key).

-- (a) Autosave metadata and idempotency. Legacy rows keep NULL.
-- draft_save_id is the id of the last request that replaced the draft (autosave saveId, restore
-- or translation requestId). With one in-flight write per locale (client contract), it is enough
-- to recognize a retry of the most recent request; see docs/DATABASE.md → Autosave.
ALTER TABLE document_locales ADD COLUMN draft_saved_at TEXT;
ALTER TABLE document_locales ADD COLUMN draft_saved_by TEXT;
ALTER TABLE document_locales ADD COLUMN draft_save_id TEXT;

-- (b) Draft-level, version-bound translation approval. A human approved exactly
-- translation_approved_draft_version of this draft against translation_approved_source_revision_id
-- (a published revision of the source locale). Any later draft change moves draft_version, so
-- the approval no longer matches and publishing requires a new approval. Kept after a draft
-- change as a record of the last approval.
ALTER TABLE document_locales ADD COLUMN translation_approved_draft_version INTEGER
  CHECK (translation_approved_draft_version IS NULL OR translation_approved_draft_version >= 0);
ALTER TABLE document_locales ADD COLUMN translation_approved_source_revision_id TEXT
  REFERENCES content_revisions (id) ON DELETE RESTRICT;
ALTER TABLE document_locales ADD COLUMN translation_approved_at TEXT;
ALTER TABLE document_locales ADD COLUMN translation_approved_by TEXT;

-- translation_status = 'approved' may only describe the exact current draft version, approved
-- against the draft's own source revision, which must be a published revision. ('ai_draft' means
-- "translation, review required"; the API never exposes that name.) Scoped to the columns that
-- change approval relevance, so statements that only move other columns are not affected.
CREATE TRIGGER document_locales_approval_matches_draft
BEFORE UPDATE OF draft_version, translation_status, translation_approved_draft_version,
                 translation_approved_source_revision_id ON document_locales
WHEN NEW.translation_status = 'approved' AND (
     NEW.translation_approved_draft_version IS NOT NEW.draft_version
  OR NEW.translation_approved_source_revision_id IS NOT NEW.translation_source_revision_id
  OR (SELECT revision_type FROM content_revisions
       WHERE id = NEW.translation_approved_source_revision_id) IS NOT 'published')
BEGIN
  SELECT RAISE(ABORT, 'translation approval must match the current draft');
END;

-- (c) Immutable provenance of published translation revisions: the source locale's published
-- revision the translation was approved against. Published translation freshness is computed from
-- this value (published_translation_freshness), never from mutable draft metadata.
ALTER TABLE content_revisions ADD COLUMN translation_source_revision_id TEXT
  REFERENCES content_revisions (id) ON DELETE RESTRICT;

-- Why a checkpoint exists. NULL for published revisions and for checkpoints written before 0003.
ALTER TABLE content_revisions ADD COLUMN checkpoint_reason TEXT
  CHECK (checkpoint_reason IS NULL OR checkpoint_reason IN
         ('auto', 'manual', 'before_restore', 'restore', 'before_translation'));

-- Provenance only on published revisions, and only pointing at a published revision of another
-- locale of the same document.
CREATE TRIGGER content_revisions_provenance_valid
BEFORE INSERT ON content_revisions
WHEN NEW.translation_source_revision_id IS NOT NULL AND (
     NEW.revision_type <> 'published'
  OR NOT EXISTS (
       SELECT 1
         FROM content_revisions AS s
         JOIN document_locales AS sl ON sl.id = s.document_locale_id
         JOIN document_locales AS tl ON tl.id = NEW.document_locale_id
        WHERE s.id = NEW.translation_source_revision_id
          AND s.revision_type = 'published'
          AND sl.document_id = tl.document_id
          AND sl.id <> tl.id))
BEGIN
  SELECT RAISE(ABORT, 'invalid translation provenance');
END;

CREATE TRIGGER content_revisions_published_has_no_reason
BEFORE INSERT ON content_revisions
WHEN NEW.revision_type = 'published' AND NEW.checkpoint_reason IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'published revisions have no checkpoint_reason');
END;

-- Content validation depends on the document type; it never changes.
CREATE TRIGGER documents_type_immutable
BEFORE UPDATE OF type ON documents
WHEN NEW.type <> OLD.type
BEGIN
  SELECT RAISE(ABORT, 'document type is immutable');
END;

-- (d) Freshness views. translation_freshness (0001) compares the *draft's* source revision with
-- the source's current published revision; draft_translation_freshness is the explicit name for
-- it. published_translation_freshness compares the provenance of the *currently published*
-- translation revision instead: approving or editing an unpublished draft never changes it.
CREATE VIEW draft_translation_freshness AS
SELECT * FROM translation_freshness;

CREATE VIEW published_translation_freshness AS
SELECT
  t.id AS document_locale_id,
  t.document_id,
  t.locale,
  t.published_revision_id,
  pr.translation_source_revision_id AS published_source_revision_id,
  s.id AS source_locale_id,
  s.published_revision_id AS source_current_published_revision_id,
  CASE
    WHEN s.published_revision_id IS pr.translation_source_revision_id THEN 0
    ELSE 1
  END AS is_outdated
FROM document_locales AS t
JOIN content_revisions AS pr ON pr.id = t.published_revision_id
JOIN content_revisions AS sr ON sr.id = pr.translation_source_revision_id
JOIN document_locales AS s ON s.id = sr.document_locale_id;

-- (e) Indexes for checkpoint-retention reference checks and foreign-key checks on delete.
CREATE INDEX content_revisions_restored_from_idx
  ON content_revisions (restored_from_revision_id)
  WHERE restored_from_revision_id IS NOT NULL;
CREATE INDEX content_revisions_provenance_idx
  ON content_revisions (translation_source_revision_id)
  WHERE translation_source_revision_id IS NOT NULL;
CREATE INDEX document_locales_translation_revision_idx
  ON document_locales (translation_source_revision_id)
  WHERE translation_source_revision_id IS NOT NULL;
CREATE INDEX document_locales_approved_source_idx
  ON document_locales (translation_approved_source_revision_id)
  WHERE translation_approved_source_revision_id IS NOT NULL;

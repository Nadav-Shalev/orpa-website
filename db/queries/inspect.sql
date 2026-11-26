-- Read-only overview of the LOCAL database: npm run db:inspect:local

-- Schema objects (tables, views, indexes, triggers).
SELECT type, name, tbl_name
  FROM sqlite_master
 WHERE name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'
 ORDER BY type, name;

-- Applied migrations.
SELECT id, name, applied_at FROM d1_migrations ORDER BY id;

-- Row counts per table (one row; D1 limits the number of terms in a compound SELECT).
SELECT
  (SELECT COUNT(*) FROM documents) AS documents,
  (SELECT COUNT(*) FROM document_locales) AS document_locales,
  (SELECT COUNT(*) FROM content_revisions) AS content_revisions,
  (SELECT COUNT(*) FROM media_assets) AS media_assets,
  (SELECT COUNT(*) FROM categories) AS categories,
  (SELECT COUNT(*) FROM document_categories) AS document_categories,
  (SELECT COUNT(*) FROM site_settings) AS site_settings,
  (SELECT COUNT(*) FROM audit_events) AS audit_events;

-- Localized documents with publication and translation state.
SELECT dl.route_path, d.type, dl.draft_version, dl.published_revision_id, dl.translation_status,
       f.is_outdated AS translation_outdated, d.archived_at
  FROM document_locales AS dl
  JOIN documents AS d ON d.id = dl.document_id
  LEFT JOIN translation_freshness AS f ON f.document_locale_id = dl.id
 ORDER BY dl.route_path;

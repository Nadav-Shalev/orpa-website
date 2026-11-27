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

-- Authentication (ORPA-003): row counts. Never select secrets, hashes, or tokens here.
SELECT
  (SELECT COUNT(*) FROM users) AS users,
  (SELECT COUNT(*) FROM auth_accounts) AS auth_accounts,
  (SELECT COUNT(*) FROM auth_sessions) AS auth_sessions,
  (SELECT COUNT(*) FROM auth_verifications) AS auth_verifications,
  (SELECT COUNT(*) FROM auth_two_factors) AS auth_two_factors,
  (SELECT COUNT(*) FROM auth_rate_limits) AS auth_rate_limits;

-- Accounts: role and two-factor status.
SELECT u.email, u.role, u.two_factor_enabled, tf.verified AS totp_verified,
       (SELECT COUNT(*) FROM auth_sessions AS s
         WHERE s.user_id = u.id AND s.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         AS active_sessions
  FROM users AS u
  LEFT JOIN auth_two_factors AS tf ON tf.user_id = u.id
 ORDER BY u.email;

-- Localized documents with publication and translation state. draft_source_outdated: the draft
-- is based on a source revision that is no longer the source's published one;
-- published_outdated: the LIVE translation's provenance is no longer the source's published one.
SELECT dl.route_path, d.type, dl.draft_version, dl.published_revision_id, dl.translation_status,
       dl.translation_approved_draft_version AS approved_version,
       f.is_outdated AS draft_source_outdated, pf.is_outdated AS published_outdated, d.archived_at
  FROM document_locales AS dl
  JOIN documents AS d ON d.id = dl.document_id
  LEFT JOIN draft_translation_freshness AS f ON f.document_locale_id = dl.id
  LEFT JOIN published_translation_freshness AS pf ON pf.document_locale_id = dl.id
 ORDER BY dl.route_path;

-- Revisions per locale by type and checkpoint reason.
SELECT dl.route_path, r.revision_type, r.checkpoint_reason, COUNT(*) AS revisions
  FROM content_revisions AS r
  JOIN document_locales AS dl ON dl.id = r.document_locale_id
 GROUP BY dl.route_path, r.revision_type, r.checkpoint_reason
 ORDER BY dl.route_path, r.revision_type, r.checkpoint_reason;

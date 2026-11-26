-- Integrity checks for the LOCAL database: npm run db:verify:local
-- Healthy result: quick_check returns "ok"; every other statement returns NO rows.
-- (Separate statements rather than one UNION: D1 limits the terms in a compound SELECT.)

PRAGMA quick_check;

PRAGMA foreign_key_check;

-- Invariants the schema cannot express as constraints. Each returned row is a problem.

-- A locale's published pointer must reference a 'published' revision.
SELECT dl.id AS locale_with_non_published_pointer
  FROM document_locales AS dl
  JOIN content_revisions AS r ON r.id = dl.published_revision_id
 WHERE r.revision_type <> 'published';

-- A revision cannot snapshot a draft version newer than the locale's current draft.
SELECT r.id AS revision_ahead_of_draft
  FROM content_revisions AS r
  JOIN document_locales AS dl ON dl.id = r.document_locale_id
 WHERE r.draft_version > dl.draft_version;

-- Categories apply to articles only.
SELECT dc.document_id AS non_article_with_category, dc.category_id
  FROM document_categories AS dc
  JOIN documents AS d ON d.id = dc.document_id
 WHERE d.type <> 'article';

-- Timestamps never go backwards.
SELECT id AS document_updated_before_created FROM documents WHERE updated_at < created_at;
SELECT id AS locale_updated_before_created FROM document_locales WHERE updated_at < created_at;

-- Authentication (ORPA-003).
-- Every user signs in with a credential (email + password) account.
SELECT u.id AS user_without_credential_account
  FROM users AS u
 WHERE NOT EXISTS (SELECT 1 FROM auth_accounts AS a
                    WHERE a.user_id = u.id AND a.provider_id = 'credential');

-- A user marked as enrolled has a verified TOTP enrollment.
SELECT u.id AS enrolled_user_without_verified_totp
  FROM users AS u
 WHERE u.two_factor_enabled = 1
   AND NOT EXISTS (SELECT 1 FROM auth_two_factors AS tf
                    WHERE tf.user_id = u.id AND tf.verified = 1);

-- Only enrolled users can hold sessions that passed a second factor.
SELECT s.id AS two_factor_session_of_unenrolled_user
  FROM auth_sessions AS s
  JOIN users AS u ON u.id = s.user_id
 WHERE s.assurance = 'two_factor' AND u.two_factor_enabled = 0;

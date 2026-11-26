import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { locales } from '@/i18n/config';
import { localizePath } from '@/i18n/utils';
import { documentTypes, revisionTypes } from '@/server/db/schema';

import {
  CHECK,
  createTestDatabase,
  exec,
  FOREIGN_KEY,
  insertDocument,
  insertLocale,
  insertRevision,
  publish,
  uid,
  UNIQUE,
  type TestDatabase,
} from './helpers';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});

afterAll(async () => {
  await t?.dispose();
});

describe('document_locales uniqueness', () => {
  it('rejects a second row for the same document and locale', async () => {
    const documentId = await insertDocument(t.db);
    await insertLocale(t.db, { documentId, locale: 'he' });
    await expect(insertLocale(t.db, { documentId, locale: 'he' })).rejects.toThrow(UNIQUE);
  });

  it('allows one row per locale for the same document', async () => {
    const documentId = await insertDocument(t.db);
    await insertLocale(t.db, { documentId, locale: 'he' });
    await expect(insertLocale(t.db, { documentId, locale: 'en' })).resolves.toBeTypeOf('string');
  });

  it('rejects a duplicate route path, even across documents', async () => {
    const routePath = `/he/${uid('shared')}`;
    await insertLocale(t.db, { documentId: await insertDocument(t.db), locale: 'he', routePath });
    await expect(
      insertLocale(t.db, { documentId: await insertDocument(t.db), locale: 'he', routePath }),
    ).rejects.toThrow(UNIQUE);
  });
});

describe('locales', () => {
  it.each(['fr', 'HE', 'he-IL', ''])('rejects the invalid locale %j', async (locale) => {
    const documentId = await insertDocument(t.db);
    await expect(
      insertLocale(t.db, { documentId, locale, routePath: `/${locale}/${uid('x')}` }),
    ).rejects.toThrow(CHECK);
  });

  it.each(locales)(
    'accepts the configured locale %s (SQL matches src/i18n/config.ts)',
    async (locale) => {
      const documentId = await insertDocument(t.db);
      await expect(insertLocale(t.db, { documentId, locale })).resolves.toBeTypeOf('string');
    },
  );
});

describe('route paths respect locale boundaries and the canonical form', () => {
  it.each([
    ['he', '/he'],
    ['he', '/he/about'],
    ['en', '/en'],
    ['en', '/en/articles/example'],
    ['he', '/he/אודות'],
    ['he', "/he/o'reilly"],
  ])('accepts %s route %s', async (locale, routePath) => {
    const documentId = await insertDocument(t.db);
    await expect(insertLocale(t.db, { documentId, locale, routePath })).resolves.toBeTypeOf(
      'string',
    );
  });

  it.each([
    ['he', '/hello', 'shares a prefix with the locale but is not inside it'],
    ['en', '/english', 'shares a prefix with the locale but is not inside it'],
    ['he', '/en/about', 'belongs to another locale'],
    ['he', '/HE/about', 'is not lower-case'],
    ['he', '/he/about/', 'has a trailing slash'],
    ['he', '/he/', 'has a trailing slash'],
    ['he', '/he//about', 'has an empty segment'],
    ['he', '/he?x=1', 'has a query string'],
    ['he', '/he#top', 'has a fragment'],
    ['he', '/he/a b', 'contains a space'],
    ['he', 'he/about', 'has no leading slash'],
    ['he', '/', 'is the root'],
    ['he', '', 'is empty'],
  ])('rejects %s route %j (%s)', async (locale, routePath) => {
    const documentId = await insertDocument(t.db);
    await expect(insertLocale(t.db, { documentId, locale, routePath })).rejects.toThrow(CHECK);
  });

  // The locale home paths ('/he', '/en') are covered by the table above.
  it.each(locales)('accepts paths built by localizePath for %s', async (locale) => {
    for (const path of [`${uid('page')}/`, `/articles/${uid('article')}`]) {
      const documentId = await insertDocument(t.db);
      const routePath = localizePath(locale, path);
      await expect(insertLocale(t.db, { documentId, locale, routePath })).resolves.toBeTypeOf(
        'string',
      );
    }
  });
});

describe('value lists match src/server/db/schema.ts', () => {
  it.each(documentTypes)('accepts document type %s', async (type) => {
    await expect(insertDocument(t.db, type)).resolves.toBeTypeOf('string');
  });

  it('rejects an unknown document type', async () => {
    await expect(insertDocument(t.db, 'blog_post')).rejects.toThrow(CHECK);
  });

  it.each(revisionTypes)('accepts revision type %s', async (type) => {
    const localeId = await insertLocale(t.db, {
      documentId: await insertDocument(t.db),
      locale: 'he',
    });
    await expect(insertRevision(t.db, { localeId, number: 1, type })).resolves.toBeTypeOf('string');
  });
});

describe('numeric checks', () => {
  it('rejects a negative draft version', async () => {
    const localeId = await insertLocale(t.db, {
      documentId: await insertDocument(t.db),
      locale: 'he',
    });
    await expect(
      exec(t.db, 'UPDATE document_locales SET draft_version = -1 WHERE id = ?', localeId),
    ).rejects.toThrow(CHECK);
  });

  it('rejects revision number 0 and a duplicate revision number', async () => {
    const localeId = await insertLocale(t.db, {
      documentId: await insertDocument(t.db),
      locale: 'he',
    });
    await expect(insertRevision(t.db, { localeId, number: 0, type: 'checkpoint' })).rejects.toThrow(
      CHECK,
    );
    await insertRevision(t.db, { localeId, number: 1, type: 'checkpoint' });
    await expect(insertRevision(t.db, { localeId, number: 1, type: 'checkpoint' })).rejects.toThrow(
      UNIQUE,
    );
  });
});

describe('JSON columns accept only JSON objects', () => {
  it.each(['[1, 2]', '"text"', '42', 'null', '{not json'])(
    'rejects draft_json %j',
    async (draftJson) => {
      const documentId = await insertDocument(t.db);
      await expect(insertLocale(t.db, { documentId, locale: 'he', draftJson })).rejects.toThrow(
        /CHECK constraint failed|malformed JSON/,
      );
    },
  );

  it('rejects a non-object snapshot, setting, or audit metadata', async () => {
    const localeId = await insertLocale(t.db, {
      documentId: await insertDocument(t.db),
      locale: 'he',
    });
    await expect(
      insertRevision(t.db, { localeId, number: 1, type: 'checkpoint', snapshotJson: '[]' }),
    ).rejects.toThrow(CHECK);
    await expect(
      exec(t.db, 'INSERT INTO site_settings (key, value_json) VALUES (?, ?)', 'contact', '[]'),
    ).rejects.toThrow(CHECK);
    await expect(
      exec(
        t.db,
        `INSERT INTO audit_events (id, action, entity_type, entity_id, metadata_json)
         VALUES (?, 'document.publish', 'document', 'x', '"text"')`,
        uid('audit'),
      ),
    ).rejects.toThrow(CHECK);
  });
});

describe('foreign keys are enforced', () => {
  it('rejects a locale for a missing document', async () => {
    await expect(
      insertLocale(t.db, { documentId: 'missing-document', locale: 'he' }),
    ).rejects.toThrow(FOREIGN_KEY);
  });

  it('rejects a revision for a missing locale', async () => {
    await expect(
      insertRevision(t.db, { localeId: 'missing-locale', number: 1, type: 'checkpoint' }),
    ).rejects.toThrow(FOREIGN_KEY);
  });

  it('rejects publishing a missing revision or a revision of another locale', async () => {
    const documentId = await insertDocument(t.db);
    const he = await insertLocale(t.db, { documentId, locale: 'he' });
    const en = await insertLocale(t.db, { documentId, locale: 'en' });
    const enRevision = await insertRevision(t.db, { localeId: en, number: 1, type: 'published' });
    await expect(publish(t.db, he, 'missing-revision')).rejects.toThrow(/FOREIGN KEY|published/);
    await expect(publish(t.db, he, enRevision)).rejects.toThrow(FOREIGN_KEY);
  });

  it('rejects a restore source from another locale', async () => {
    const documentId = await insertDocument(t.db);
    const he = await insertLocale(t.db, { documentId, locale: 'he' });
    const en = await insertLocale(t.db, { documentId, locale: 'en' });
    const enRevision = await insertRevision(t.db, { localeId: en, number: 1, type: 'checkpoint' });
    await expect(
      insertRevision(t.db, {
        localeId: he,
        number: 1,
        type: 'checkpoint',
        restoredFromId: enRevision,
      }),
    ).rejects.toThrow(FOREIGN_KEY);
  });

  it('rejects category links to missing documents or categories', async () => {
    const documentId = await insertDocument(t.db, 'article');
    await expect(
      exec(
        t.db,
        'INSERT INTO document_categories (document_id, category_id) VALUES (?, ?)',
        documentId,
        'missing-category',
      ),
    ).rejects.toThrow(FOREIGN_KEY);
  });
});

describe('translation source constraints', () => {
  async function sourceWithRevision() {
    const documentId = await insertDocument(t.db);
    const he = await insertLocale(t.db, { documentId, locale: 'he' });
    const revision = await insertRevision(t.db, { localeId: he, number: 1, type: 'published' });
    return { documentId, he, revision };
  }

  it('accepts a translation that points to a revision of the source locale', async () => {
    const { documentId, he, revision } = await sourceWithRevision();
    await expect(
      insertLocale(t.db, {
        documentId,
        locale: 'en',
        translationStatus: 'approved',
        sourceLocaleId: he,
        sourceRevisionId: revision,
      }),
    ).resolves.toBeTypeOf('string');
  });

  it('rejects an original with source columns', async () => {
    const { documentId, he, revision } = await sourceWithRevision();
    await expect(
      insertLocale(t.db, {
        documentId,
        locale: 'en',
        translationStatus: 'original',
        sourceLocaleId: he,
        sourceRevisionId: revision,
      }),
    ).rejects.toThrow(CHECK);
  });

  it.each(['ai_draft', 'approved'])('rejects %s without a source revision', async (status) => {
    const { documentId, he } = await sourceWithRevision();
    await expect(
      insertLocale(t.db, {
        documentId,
        locale: 'en',
        translationStatus: status,
        sourceLocaleId: he,
      }),
    ).rejects.toThrow(CHECK);
  });

  it('rejects an unknown translation status', async () => {
    const { documentId } = await sourceWithRevision();
    await expect(
      insertLocale(t.db, { documentId, locale: 'en', translationStatus: 'machine' }),
    ).rejects.toThrow(CHECK);
  });

  it('rejects a locale row that names itself as its source', async () => {
    const { documentId } = await sourceWithRevision();
    const en = await insertLocale(t.db, { documentId, locale: 'en' });
    // A revision of the row itself satisfies both foreign keys, so only the CHECK can stop it.
    const enRevision = await insertRevision(t.db, { localeId: en, number: 1, type: 'published' });
    await expect(
      exec(
        t.db,
        `UPDATE document_locales
            SET translation_status = 'ai_draft', translation_source_locale_id = ?,
                translation_source_revision_id = ?
          WHERE id = ?`,
        en,
        enRevision,
        en,
      ),
    ).rejects.toThrow(CHECK);
  });

  it('rejects a source locale from another document', async () => {
    const other = await sourceWithRevision();
    const documentId = await insertDocument(t.db);
    await expect(
      insertLocale(t.db, {
        documentId,
        locale: 'en',
        translationStatus: 'ai_draft',
        sourceLocaleId: other.he,
        sourceRevisionId: other.revision,
      }),
    ).rejects.toThrow(FOREIGN_KEY);
  });

  it('rejects a source revision that belongs to a different locale', async () => {
    const { documentId, he } = await sourceWithRevision();
    const elsewhere = await sourceWithRevision();
    await expect(
      insertLocale(t.db, {
        documentId,
        locale: 'en',
        translationStatus: 'ai_draft',
        sourceLocaleId: he,
        sourceRevisionId: elsewhere.revision,
      }),
    ).rejects.toThrow(FOREIGN_KEY);
  });
});

describe('other table checks', () => {
  it('requires archived_at whenever archived_by is set', async () => {
    await expect(
      exec(
        t.db,
        "INSERT INTO documents (id, type, archived_by) VALUES (?, 'page', 'someone')",
        uid('doc'),
      ),
    ).rejects.toThrow(CHECK);
  });

  it('rejects category slugs containing a slash and duplicate slugs', async () => {
    const insertCategory = (slugHe: string, slugEn: string) =>
      exec(
        t.db,
        `INSERT INTO categories (id, slug_he, slug_en, name_he, name_en)
         VALUES (?, ?, ?, 'שם', 'Name')`,
        uid('cat'),
        slugHe,
        slugEn,
      );
    await expect(insertCategory('a/b', uid('en'))).rejects.toThrow(CHECK);
    const slugEn = uid('en');
    await insertCategory(uid('he'), slugEn);
    await expect(insertCategory(uid('he'), slugEn)).rejects.toThrow(UNIQUE);
  });

  it('rejects malformed setting keys and audit actions', async () => {
    await expect(
      exec(t.db, "INSERT INTO site_settings (key, value_json) VALUES ('Contact Info', '{}')"),
    ).rejects.toThrow(CHECK);
    await expect(
      exec(
        t.db,
        `INSERT INTO audit_events (id, action, entity_type, entity_id)
         VALUES (?, 'Publish Now', 'document', 'x')`,
        uid('audit'),
      ),
    ).rejects.toThrow(CHECK);
  });

  it('rejects invalid media metadata', async () => {
    const insertMedia = (key: string, mime: string, size: number) =>
      exec(
        t.db,
        `INSERT INTO media_assets (id, object_key, mime_type, original_filename, size_bytes)
         VALUES (?, ?, ?, 'file.png', ?)`,
        uid('media'),
        key,
        mime,
        size,
      );
    await expect(insertMedia('/leading-slash.png', 'image/png', 1)).rejects.toThrow(CHECK);
    await expect(insertMedia(uid('key'), 'png', 1)).rejects.toThrow(CHECK);
    await expect(insertMedia(uid('key'), 'image/png', -1)).rejects.toThrow(CHECK);
    await expect(insertMedia(uid('key'), 'image/png', 0)).resolves.toBeDefined();
  });
});

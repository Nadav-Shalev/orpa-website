/**
 * Category definitions (global metadata, `content.publish`). Server-only.
 *
 * Definitions — slugs, names, order, archive state — take effect on the public site immediately
 * (owner decision). Assignments to articles are NOT here: they live in each article locale's
 * versioned content (`categoryIds`) and become public only when that locale is published.
 */
import type { CategoryItem, CreateCategoryRequest, UpdateCategoryRequest } from '@/lib/content/api';
import { isValidSlug, normalizeSlug } from '@/lib/content/routes';
import type { ContentIssue } from '@/lib/content/schema';
import { queryAll, queryFirst } from '@/server/db/query';
import type { CategoryRow } from '@/server/db/schema';

import { auditStatement } from './audit';
import { fail, notFound, ok, uniqueViolation, type ContentContext, type Result } from './result';

function toItem(row: CategoryRow): CategoryItem {
  return {
    id: row.id,
    slugHe: row.slug_he,
    slugEn: row.slug_en,
    nameHe: row.name_he,
    nameEn: row.name_en,
    sortOrder: row.sort_order,
    archived: row.archived_at !== null,
  };
}

function readCategory(db: D1Database, id: string) {
  return queryFirst<CategoryRow>(db, 'SELECT * FROM categories WHERE id = ?', [id]);
}

export async function listCategories(db: D1Database): Promise<Result<{ items: CategoryItem[] }>> {
  const rows = await queryAll<CategoryRow>(
    db,
    'SELECT * FROM categories ORDER BY sort_order, name_he, id',
  );
  return ok({ items: rows.map(toItem) });
}

type CategoryFields = Omit<CreateCategoryRequest, 'id'>;

/** Normalizes and checks slugs and names; returns the clean values or the problems. */
function cleanFields<T extends Partial<CategoryFields>>(input: T): Result<T> {
  const issues: ContentIssue[] = [];
  const clean = { ...input };
  for (const key of ['slugHe', 'slugEn'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    const slug = normalizeSlug(value);
    if (!isValidSlug(slug)) issues.push({ path: [key], code: 'invalid_slug' });
    clean[key] = slug as T[typeof key];
  }
  for (const key of ['nameHe', 'nameEn'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (value.trim() === '') issues.push({ path: [key], code: 'required' });
    clean[key] = value.trim() as T[typeof key];
  }
  return issues.length ? fail(400, 'invalid_request', { issues }) : ok(clean);
}

export async function createCategory(
  ctx: ContentContext,
  input: CreateCategoryRequest,
): Promise<Result<CategoryItem>> {
  const { db } = ctx;
  const cleaned = cleanFields(input);
  if (!cleaned.ok) return cleaned;
  const fields = cleaned.value;

  const replay = async (): Promise<Result<CategoryItem>> => {
    const existing = await readCategory(db, input.id);
    if (!existing) return fail(422, 'idempotency_key_reused');
    const same =
      existing.slug_he === fields.slugHe &&
      existing.slug_en === fields.slugEn &&
      existing.name_he === fields.nameHe &&
      existing.name_en === fields.nameEn &&
      existing.sort_order === fields.sortOrder;
    return same ? ok(toItem(existing)) : fail(422, 'idempotency_key_reused');
  };
  if (await readCategory(db, input.id)) return replay();

  const now = ctx.now.toISOString();
  try {
    await db.batch([
      db
        .prepare(
          `INSERT INTO categories
             (id, slug_he, slug_en, name_he, name_en, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          input.id,
          fields.slugHe,
          fields.slugEn,
          fields.nameHe,
          fields.nameEn,
          fields.sortOrder,
          now,
          now,
        ),
      auditStatement(
        db,
        {
          action: 'category.create',
          entityType: 'category',
          entityId: input.id,
          actorId: ctx.actorId,
          now: ctx.now,
          metadata: { slugHe: fields.slugHe, slugEn: fields.slugEn },
        },
        { where: 'EXISTS (SELECT 1 FROM categories WHERE id = ?)', params: [input.id] },
      ),
    ]);
  } catch (error) {
    const unique = uniqueViolation(error);
    if (unique === 'categories.id') return replay();
    if (unique === 'categories.slug_he' || unique === 'categories.slug_en') {
      return fail(409, 'category_slug_taken');
    }
    throw error;
  }
  const created = await readCategory(db, input.id);
  return created ? ok(toItem(created), 201) : notFound();
}

const columns: Record<keyof CategoryFields, string> = {
  slugHe: 'slug_he',
  slugEn: 'slug_en',
  nameHe: 'name_he',
  nameEn: 'name_en',
  sortOrder: 'sort_order',
};

/** Partial update of a definition (last write wins; audited with the changed field names). */
export async function updateCategory(
  ctx: ContentContext,
  id: string,
  input: UpdateCategoryRequest,
): Promise<Result<CategoryItem>> {
  const { db } = ctx;
  const cleaned = cleanFields(input);
  if (!cleaned.ok) return cleaned;
  const entries = Object.entries(cleaned.value).filter(([, value]) => value !== undefined) as [
    keyof CategoryFields,
    string | number,
  ][];
  if (!(await readCategory(db, id))) return notFound();

  const now = ctx.now.toISOString();
  const assignments = entries.map(([key]) => `${columns[key]} = ?`).join(', ');
  try {
    await db.batch([
      auditStatement(
        db,
        {
          action: 'category.update',
          entityType: 'category',
          entityId: id,
          actorId: ctx.actorId,
          now: ctx.now,
          metadata: { fields: entries.map(([key]) => key) },
        },
        { where: 'EXISTS (SELECT 1 FROM categories WHERE id = ?)', params: [id] },
      ),
      db
        .prepare(`UPDATE categories SET ${assignments}, updated_at = ? WHERE id = ?`)
        .bind(...entries.map(([, value]) => value), now, id),
    ]);
  } catch (error) {
    const unique = uniqueViolation(error);
    if (unique === 'categories.slug_he' || unique === 'categories.slug_en') {
      return fail(409, 'category_slug_taken');
    }
    throw error;
  }
  const updated = await readCategory(db, id);
  return updated ? ok(toItem(updated)) : notFound();
}

/** Archives (hides from the public site immediately) or restores a definition. */
export async function setCategoryArchived(
  ctx: ContentContext,
  id: string,
  archive: boolean,
): Promise<Result<{ archived: boolean; changed: boolean }>> {
  const { db } = ctx;
  const now = ctx.now.toISOString();
  const precondition = archive
    ? 'id = ? AND archived_at IS NULL'
    : 'id = ? AND archived_at IS NOT NULL';
  const results = await db.batch([
    auditStatement(
      db,
      {
        action: archive ? 'category.archive' : 'category.unarchive',
        entityType: 'category',
        entityId: id,
        actorId: ctx.actorId,
        now: ctx.now,
      },
      { where: `EXISTS (SELECT 1 FROM categories WHERE ${precondition})`, params: [id] },
    ),
    db
      .prepare(`UPDATE categories SET archived_at = ?, updated_at = ? WHERE ${precondition}`)
      .bind(archive ? now : null, now, id),
  ]);
  if (results[1]?.meta.changes === 1) return ok({ archived: archive, changed: true });
  return (await readCategory(db, id)) ? ok({ archived: archive, changed: false }) : notFound();
}

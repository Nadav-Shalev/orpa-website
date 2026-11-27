import { describe, expect, it } from 'vitest';

import {
  changeRouteRequest,
  contentErrorCodes,
  createCategoryRequest,
  createDocumentRequest,
  isContentErrorResponse,
  isSaveDraftResponse,
  publishRequest,
  saveDraftRequest,
  unpublishRequest,
  updateCategoryRequest,
} from '@/lib/content/api';

const uuid = '0b6f2c1e-3a4d-4b5c-8d9e-0f1a2b3c4d5e';

describe('content API contract', () => {
  it('has unique error codes and never exposes the stored ai_draft status', () => {
    expect(new Set(contentErrorCodes).size).toBe(contentErrorCodes.length);
    expect(contentErrorCodes.join(' ')).not.toContain('ai_draft');
  });

  it('accepts well-formed requests', () => {
    expect(
      createDocumentRequest.safeParse({ id: uuid, type: 'article', locale: 'he', slug: 'x' })
        .success,
    ).toBe(true);
    expect(saveDraftRequest.safeParse({ baseVersion: 0, saveId: uuid, content: {} }).success).toBe(
      true,
    );
    expect(changeRouteRequest.safeParse({ slug: 'x', expectedRoutePath: '/he/x' }).success).toBe(
      true,
    );
    expect(publishRequest.safeParse({ expectedDraftVersion: 3 }).success).toBe(true);
    expect(unpublishRequest.safeParse({ expectedPublishedRevisionId: 'rev-1' }).success).toBe(true);
  });

  it('rejects extra keys, wrong types, and missing concurrency fields', () => {
    expect(
      createDocumentRequest.safeParse({
        id: uuid,
        type: 'article',
        locale: 'he',
        slug: 'x',
        role: 'admin',
      }).success,
    ).toBe(false);
    expect(
      createDocumentRequest.safeParse({
        id: 'not-a-uuid',
        type: 'article',
        locale: 'he',
        slug: 'x',
      }).success,
    ).toBe(false);
    expect(
      createDocumentRequest.safeParse({ id: uuid, type: 'blog', locale: 'he', slug: 'x' }).success,
    ).toBe(false);
    expect(
      createDocumentRequest.safeParse({ id: uuid, type: 'page', locale: 'fr', slug: 'x' }).success,
    ).toBe(false);
    expect(saveDraftRequest.safeParse({ baseVersion: -1, saveId: uuid, content: {} }).success).toBe(
      false,
    );
    expect(
      saveDraftRequest.safeParse({ baseVersion: 1.5, saveId: uuid, content: {} }).success,
    ).toBe(false);
    expect(changeRouteRequest.safeParse({ slug: 'x' }).success).toBe(false);
    expect(unpublishRequest.safeParse({}).success).toBe(false);
    expect(publishRequest.safeParse({ expectedDraftVersion: '3' }).success).toBe(false);
  });

  it('validates category requests', () => {
    const category = {
      id: uuid,
      slugHe: 'דוגמה',
      slugEn: 'sample',
      nameHe: 'דוגמה',
      nameEn: 'Sample',
      sortOrder: 1,
    };
    expect(createCategoryRequest.safeParse(category).success).toBe(true);
    expect(updateCategoryRequest.safeParse({ nameEn: 'New' }).success).toBe(true);
    expect(updateCategoryRequest.safeParse({}).success).toBe(false);
    expect(updateCategoryRequest.safeParse({ id: uuid }).success).toBe(false);
  });

  it('guards responses at runtime', () => {
    expect(isContentErrorResponse({ error: 'draft_conflict', current: { draftVersion: 2 } })).toBe(
      true,
    );
    expect(isContentErrorResponse({ error: 'something_else' })).toBe(false);
    expect(
      isSaveDraftResponse({
        draftVersion: 2,
        savedAt: 'x',
        replayed: false,
        checkpointCreated: true,
      }),
    ).toBe(true);
    expect(
      isSaveDraftResponse({
        draftVersion: '2',
        savedAt: 'x',
        replayed: false,
        checkpointCreated: true,
      }),
    ).toBe(false);
  });
});

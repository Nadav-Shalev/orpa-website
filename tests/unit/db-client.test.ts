import { describe, expect, it } from 'vitest';

import { DatabaseUnavailableError, getDatabase, isD1Database } from '@/server/db/client';
import { parseJsonObject, toJson } from '@/server/db/json';

const fakeDb = { prepare: () => ({}), batch: async () => [] };

describe('getDatabase', () => {
  it('returns the DB binding when it looks like a D1 database', () => {
    expect(getDatabase({ DB: fakeDb })).toBe(fakeDb);
  });

  it.each([
    ['no env', undefined],
    ['null env', null],
    ['missing binding', {}],
    ['binding of the wrong type', { DB: 'not a database' }],
    ['object without prepare/batch', { DB: { query: () => null } }],
  ])('throws DatabaseUnavailableError for %s', (_label, env) => {
    expect(() => getDatabase(env)).toThrow(DatabaseUnavailableError);
  });

  it('names the missing binding without exposing other env values', () => {
    expect(() => getDatabase({ SECRET: 'do-not-leak' }, 'DB')).toThrow(
      'D1 binding "DB" is missing or invalid',
    );
  });

  it('supports another binding name', () => {
    expect(getDatabase({ OTHER: fakeDb }, 'OTHER')).toBe(fakeDb);
  });
});

describe('isD1Database', () => {
  it('requires prepare and batch functions', () => {
    expect(isD1Database(fakeDb)).toBe(true);
    expect(isD1Database({ prepare: () => ({}) })).toBe(false);
    expect(isD1Database(null)).toBe(false);
  });
});

describe('JSON column helpers', () => {
  it('round-trips nested objects with Hebrew text', () => {
    const value = { title: 'אודות', blocks: [{ type: 'paragraph', text: 'שלום', level: 2 }] };
    expect(parseJsonObject(toJson(value))).toEqual(value);
  });

  it.each(['[]', '"text"', '42', 'null'])('rejects non-object JSON %s', (text) => {
    expect(() => parseJsonObject(text)).toThrow(TypeError);
  });

  it('rejects invalid JSON', () => {
    expect(() => parseJsonObject('{not json')).toThrow(SyntaxError);
  });
});

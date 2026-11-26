import { afterEach, describe, expect, it, vi } from 'vitest';

import { handleHealthCheck } from '@/server/health';

/** Minimal D1 stand-in whose single query resolves to `row` (or rejects with `error`). */
function fakeDb(row: unknown, error?: Error) {
  return {
    batch: async () => [],
    prepare: () => ({
      bind: () => ({
        first: async () => {
          if (error) throw error;
          return row;
        },
      }),
    }),
  };
}

describe('handleHealthCheck', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('answers 200 with an uncacheable JSON body when the database responds', async () => {
    const response = await handleHealthCheck({ DB: fakeDb({ ok: 1 }) });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok', database: 'ok' });
  });

  it('answers 503 when the D1 binding is missing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await handleHealthCheck({});
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'unavailable' });
  });

  it('answers 503 without leaking error details when the query fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await handleHealthCheck({
      DB: fakeDb(null, new Error('SQLITE_ERROR: secret table name')),
    });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('secret');
    expect(log).toHaveBeenCalledOnce();
  });

  it('answers 503 for an unexpected query result', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const response = await handleHealthCheck({ DB: fakeDb(null) });
    expect(response.status).toBe(503);
  });
});

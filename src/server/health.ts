import { getDatabase } from './db/client';
import { queryFirst } from './db/query';

const headers = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

function json(status: number, body: Record<string, string>): Response {
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Liveness check of the Worker and its D1 binding, using a constant query. The response reveals
 * nothing about tables, data, or configuration; failure details are logged server-side only.
 */
export async function handleHealthCheck(env: unknown): Promise<Response> {
  try {
    const db = getDatabase(env);
    const row = await queryFirst<{ ok: number }>(db, 'SELECT 1 AS ok');
    if (row?.ok !== 1) throw new Error('Unexpected result from the health query');
    return json(200, { status: 'ok', database: 'ok' });
  } catch (error) {
    console.error('[health] database check failed:', error);
    return json(503, { status: 'unavailable' });
  }
}

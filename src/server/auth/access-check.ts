import { authorize, errorResponse, jsonResponse } from './access';
import type { AuthState } from './session';

/**
 * `GET /api/admin/access-check` — the minimal admin-only endpoint that proves server-side
 * authorization end to end (anonymous 401, unfinished enrollment 403, editor 403, admin 200).
 * It returns no user data. The permission is checked against the role stored in D1 (resolved by
 * the middleware into `locals.auth`), never against anything the browser sends.
 */
export function handleAccessCheck(state: AuthState | undefined): Response {
  const result = authorize(state, 'settings.manage');
  if (!result.ok) {
    return errorResponse(result.status, result.status === 401 ? 'session_expired' : 'forbidden');
  }
  return jsonResponse(200, { status: 'ok' });
}

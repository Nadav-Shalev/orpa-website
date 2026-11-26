import type { AdminPath } from '@/lib/admin-auth';

/**
 * Full page navigation after an authentication step: the next page is rendered by the server,
 * which re-checks the session. Only known admin paths are accepted (no open redirects).
 * A separate module so tests can replace it.
 */
export function navigate(path: AdminPath): void {
  window.location.assign(path);
}

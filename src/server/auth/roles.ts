/**
 * Roles and permissions — the single source for authorization decisions. Server-only.
 *
 * This module has NO imports on purpose: scripts/auth-accounts-local.mjs loads it directly with
 * Node's TypeScript type stripping (through provisioning.ts), where `@/` aliases do not resolve.
 *
 * Authorization is denied by default: an unknown role, an unknown permission, or a missing role
 * grants nothing. Roles are read from the database through the session, never from the request.
 */

/** Must match the `users.role` CHECK in migrations/0002_auth_foundation.sql (tested). */
export const roles = ['admin', 'editor'] as const;
export type Role = (typeof roles)[number];

/**
 * Capabilities of the admin area. Everything except `admin.access` describes future features
 * (ORPA-004 / ORPA-006) and is provisional: those tasks may refine the list, but every new
 * permission must be added here and granted explicitly.
 */
export const permissions = [
  // Enter the admin area at all.
  'admin.access',
  // Pages and articles: edit drafts (autosave), publish, archive and restore.
  'content.edit',
  'content.publish',
  'content.archive',
  // Media library (R2).
  'media.manage',
  // Review and approve AI-assisted translations.
  'translations.review',
  // Administrator only: user access and administrative configuration.
  'users.manage',
  'settings.manage',
] as const;
export type Permission = (typeof permissions)[number];

const editorPermissions: readonly Permission[] = [
  'admin.access',
  'content.edit',
  'content.publish',
  'content.archive',
  'media.manage',
  'translations.review',
];

/** What each role may do. The administrator has every editor permission plus administration. */
export const rolePermissions: Readonly<Record<Role, readonly Permission[]>> = {
  editor: editorPermissions,
  admin: [...editorPermissions, 'users.manage', 'settings.manage'],
};

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (roles as readonly string[]).includes(value);
}

export function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (permissions as readonly string[]).includes(value);
}

/** Whether `role` grants `permission`. Anything unknown is denied. */
export function can(role: unknown, permission: unknown): boolean {
  if (!isRole(role) || !isPermission(permission)) return false;
  return rolePermissions[role].includes(permission);
}

/** The permissions of a role (empty for anything that is not a known role). */
export function permissionsOf(role: unknown): readonly Permission[] {
  return isRole(role) ? rolePermissions[role] : [];
}

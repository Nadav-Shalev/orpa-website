import { describe, expect, it } from 'vitest';

import {
  can,
  isRole,
  permissions,
  permissionsOf,
  rolePermissions,
  roles,
  type Permission,
} from '@/server/auth/roles';

const adminOnly: Permission[] = ['users.manage', 'settings.manage'];
const editorPermissions: Permission[] = [
  'admin.access',
  'content.edit',
  'content.publish',
  'content.archive',
  'media.manage',
  'translations.review',
];

describe('roles and permissions', () => {
  it('defines exactly the two roles', () => {
    expect(roles).toEqual(['admin', 'editor']);
  });

  it('gives editors content, media, and translation permissions but nothing administrative', () => {
    for (const permission of editorPermissions) expect(can('editor', permission)).toBe(true);
    for (const permission of adminOnly) expect(can('editor', permission)).toBe(false);
  });

  it('gives administrators every editor permission plus administration', () => {
    for (const permission of permissions) expect(can('admin', permission)).toBe(true);
    expect(new Set(rolePermissions.admin)).toEqual(new Set(permissions));
  });

  it.each([
    ['unknown role', 'owner', 'content.edit'],
    ['role with different case', 'Admin', 'content.edit'],
    ['empty role', '', 'admin.access'],
    ['missing role', undefined, 'admin.access'],
    ['null role', null, 'admin.access'],
    ['non-string role', 1, 'admin.access'],
    ['unknown permission', 'admin', 'everything'],
    ['wildcard permission', 'admin', '*'],
  ])('denies by default: %s', (_label, role, permission) => {
    expect(can(role, permission)).toBe(false);
  });

  it('returns no permissions for unknown roles', () => {
    expect(permissionsOf('superuser')).toEqual([]);
    expect(isRole('superuser')).toBe(false);
    expect(isRole('editor')).toBe(true);
  });
});

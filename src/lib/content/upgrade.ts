/**
 * Content schema versioning. Every stored content object carries `schemaVersion`.
 *
 * Rules (docs/ORPA-004_PLAN.md §4): additive optional fields or new section types keep the
 * version; a breaking change increments `CONTENT_SCHEMA_VERSION` and adds a pure upgrade function
 * from the previous version here. Revisions are immutable, so stored snapshots are upgraded on
 * read forever — never delete an upgrader. Restoring a revision writes the upgraded content.
 */
export const CONTENT_SCHEMA_VERSION = 1;

type ContentObject = Record<string, unknown> & { schemaVersion: number };

/** `upgraders[n]` turns version n into version n + 1. None exist yet (only version 1). */
const upgraders: Readonly<Record<number, (content: ContentObject) => ContentObject>> = {};

function isVersioned(value: unknown): value is ContentObject {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Number.isInteger((value as Record<string, unknown>).schemaVersion)
  );
}

/** Upgrades stored content to the current version, or fails for unknown/future versions. */
export function upgradeContent(value: unknown): { ok: true; value: unknown } | { ok: false } {
  if (!isVersioned(value) || value.schemaVersion < 1) return { ok: false };
  let current = value;
  while (current.schemaVersion < CONTENT_SCHEMA_VERSION) {
    const upgrade = upgraders[current.schemaVersion];
    if (!upgrade) return { ok: false };
    current = upgrade(current);
  }
  return current.schemaVersion === CONTENT_SCHEMA_VERSION
    ? { ok: true, value: current }
    : { ok: false };
}

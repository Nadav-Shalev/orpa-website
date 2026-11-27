/**
 * Canonical JSON: object keys sorted recursively (arrays keep their order). Content is stored in
 * this form, so two payloads with the same meaning always produce the same text and idempotency
 * checks can compare stored drafts exactly.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, current: unknown) =>
    isPlainObject(current)
      ? Object.fromEntries(
          Object.keys(current)
            .sort()
            .map((key) => [key, current[key]]),
        )
      : current,
  );
}

/** UTF-8 size of a string in bytes. */
export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

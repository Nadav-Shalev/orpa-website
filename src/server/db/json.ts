/** Helpers for `*_json` columns, which the schema restricts to JSON objects. */

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

/** Serializes a value for a `*_json` column. */
export function toJson(value: JsonObject): string {
  return JSON.stringify(value);
}

/** Parses a `*_json` column. Throws if the text is not valid JSON or not a JSON object. */
export function parseJsonObject(text: string): JsonObject {
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('Expected a JSON object');
  }
  return value as JsonObject;
}

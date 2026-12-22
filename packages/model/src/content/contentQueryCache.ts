/**
 * @module
 * The device cache of the content window query's field indexes (ADR-0437, ADR-0414 §2, #1754):
 * one entry per document, field and document version, kept in the app data folder by the host,
 * rebuildable and never synced. An entry is read back as untrusted bytes: anything of no form,
 * too large or of another length is passed over and the index is built again from the document.
 */
import type { ContentQueryValue } from "@notorious/plugins";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import { queryValue } from "./contentQueryOrder.ts";

/**
 * Where the host keeps index entries: read and write bytes by key. Both may fail; a failed read
 * is a miss and a failed write is logged and passed over, since the index is rebuilt from the
 * document whenever it is missing.
 */
export interface ContentIndexCache {
  read(key: string): Uint8Array | null;
  write(key: string, bytes: Uint8Array): void;
}

/**
 * The most rows one cached index holds: a content document's cap.
 */
const MAX_CACHED_ROWS = 1_000_000;

/**
 * The most bytes one cached index may take before it is read.
 */
export const MAX_CACHED_INDEX_BYTES = 64 * 1024 * 1024;

/**
 * The FNV-1a hash of `bytes` as 16 hex digits: short, and the same on every run.
 */
export function versionHash(bytes: Uint8Array): string {
  // Two 32-bit halves keep the arithmetic exact without BigInt on the hot path.
  let high = 0x811c9dc5;
  let low = 0x050c5d1f;
  for (const byte of bytes) {
    low = Math.imul(low ^ byte, 0x01000193) >>> 0;
    high = Math.imul(high ^ (low & 0xff), 0x01000193) >>> 0;
  }
  return high.toString(16).padStart(8, "0") + low.toString(16).padStart(8, "0");
}

/**
 * The key of one cached index: the document's name, the field and the version's hash.
 */
export function indexCacheKey(name: string, field: string, version: Uint8Array): string {
  return `${name}/${field}/${versionHash(version)}`;
}

/**
 * One field's values by row, as bytes for the cache.
 */
export function encodeIndex(values: ReadonlyMap<string, ContentQueryValue>): Uint8Array {
  const rows = [...values.keys()];
  return new TextEncoder().encode(
    JSON.stringify({ rows, values: rows.map((row) => values.get(row) ?? null) }),
  );
}

/**
 * The values `bytes` hold, or null when they are of no form: not JSON, not two lists of one
 * length, a row that is no text, or past the caps.
 */
export function decodeIndex(bytes: Uint8Array): Map<string, ContentQueryValue> | null {
  if (bytes.byteLength > MAX_CACHED_INDEX_BYTES) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    // A torn or foreign entry is a miss: the index is built again.
    return fallbackWhenExpected(error, null, SyntaxError);
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const rows: unknown = Reflect.get(parsed, "rows");
  const values: unknown = Reflect.get(parsed, "values");
  if (!Array.isArray(rows) || !Array.isArray(values) || rows.length !== values.length) return null;
  if (rows.length > MAX_CACHED_ROWS) return null;
  const read = new Map<string, ContentQueryValue>();
  for (let index = 0; index < rows.length; index++) {
    const row: unknown = rows[index];
    if (typeof row !== "string" || row.length === 0 || row.length > 256) return null;
    read.set(row, queryValue(values[index]));
  }
  return read;
}

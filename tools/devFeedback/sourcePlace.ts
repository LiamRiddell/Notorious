/**
 * @module
 * The one rule for where an element was written (ADR-0644). The dev build writes it, the overlay
 * reads it, the store validates it and the agent's prompt quotes it, and every one of them asks
 * this file, so no copy can drift. It holds no import: the build tool, the page script and the
 * server all read it.
 */

/**
 * The longest file path kept, in characters.
 */
export const SOURCE_FILE_LONGEST = 260;

/**
 * A repository-relative path of the code the agent edits: under `packages`, `apps` or `tools`,
 * written with forward slashes, from ASCII letters, digits and `_ . @ + - space` only, so a
 * look-alike letter, a control character, a backslash, a drive letter or a leading slash never
 * matches. A parent step (`..`), a current-folder step (`.`), an empty step (`//`) and an installed
 * library (`node_modules`) never match either.
 */
export const SOURCE_FILE_PATTERN =
  /^(?!.*\.\.)(?!.*node_modules)(?!.*\/\/)(?!.*(?:^|\/)\.(?:\/|$))(?:packages|apps|tools)\/[\w.@+ /-]{1,250}$/;

/**
 * The place an element was written.
 */
export interface SourcePlace {
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

/**
 * True for a file path the rule accepts.
 */
export function isSourceFile(file: string): boolean {
  return file.length <= SOURCE_FILE_LONGEST && SOURCE_FILE_PATTERN.test(file);
}

/**
 * True for a line or a column: a whole number from zero up to eight digits, never NaN, negative or
 * fractional.
 */
export function isSourceNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 &&
    value <= 99_999_999;
}

/**
 * Reads one `file:line:column` value, or undefined for anything that is not a place the rule
 * accepts.
 */
export function parseSourceValue(value: string | null): SourcePlace | undefined {
  const parts = /^(.{1,260}):(\d{1,8}):(\d{1,8})$/.exec(value ?? "");
  const file = parts?.[1] ?? "";
  if (parts === null || !isSourceFile(file)) return undefined;
  return { file, line: Number(parts[2]), column: Number(parts[3]) };
}

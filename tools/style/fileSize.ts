/**
 * @module
 *
 * The `file-size` rule of docs/style-guide.md (#1541): a shipped source file holds at most 1,000
 * lines. Thirty-six files were over it when the rule arrived, and they are listed with the
 * length each had, in `oversizedFiles.json`. The list can only shrink: a listed file that grows
 * past its recorded length breaks the rule, a listed file that is back under the limit must be
 * taken off the list, and a file that is not listed and is over the limit breaks it. A file is
 * made smaller by moving what it holds into files of one purpose each, with no re-export left at
 * the old place.
 */
import type { Violation } from "./rules.ts";

/**
 * The most lines a shipped source file may hold.
 */
export const MAX_FILE_LINES = 1_000;

/**
 * Today's offenders, by path, with the lines each held when it was listed.
 */
export type Oversized = Readonly<Record<string, number>>;

/**
 * Whether the rule reads a path: TypeScript source that ships or builds what ships, not tests,
 * stories, frozen fixtures, generated files or declaration files.
 */
export function fileSizeIsChecked(path: string): boolean {
  if (!/\.tsx?$/.test(path) || path.endsWith(".d.ts")) return false;
  if (/(^|\/)(tests|stories|fixtures|generated)\//.test(path)) return false;
  return !/\.(test|stories)\.tsx?$/.test(path);
}

/**
 * The number of lines of a text: its line breaks, and one more for text that does not end in one.
 */
export function linesOf(text: string): number {
  if (text === "") return 0;
  const breaks = text.split("\n").length - 1;
  return text.endsWith("\n") ? breaks : breaks + 1;
}

/**
 * The `file-size` findings for one file, given the allowlist.
 */
export function checkFileSize(path: string, text: string, listed: Oversized): Violation[] {
  const lines = linesOf(text);
  // A listed file is held to the length it was listed at; any other file to the limit.
  const known = Object.hasOwn(listed, path) ? listed[path] : undefined;
  if (known === undefined) {
    if (lines <= MAX_FILE_LINES) return [];
    return [{
      path,
      line: MAX_FILE_LINES + 1,
      rule: "file-size",
      message: `holds ${lines} lines, over the ${MAX_FILE_LINES} a file may hold; split it into ` +
        "files of one purpose each, with no re-export left behind",
    }];
  }
  // A listed file that grew is the one thing the list must never allow.
  if (lines > known) {
    return [{
      path,
      line: known + 1,
      rule: "file-size",
      message: `grew to ${lines} lines from the ${known} it is listed at in ` +
        "tools/style/oversizedFiles.json; the list only shrinks",
    }];
  }
  if (lines <= MAX_FILE_LINES) {
    return [{
      path,
      line: 1,
      rule: "file-size",
      message: `holds ${lines} lines now: take it off tools/style/oversizedFiles.json`,
    }];
  }
  return [];
}

/**
 * The allowlist entries whose file no longer exists, so a file that was split or removed leaves
 * the list with it.
 */
export function staleEntries(listed: Oversized, existing: ReadonlySet<string>): Violation[] {
  return Object.keys(listed).filter((path) => !existing.has(path)).map((path) => ({
    path: "tools/style/oversizedFiles.json",
    line: 1,
    rule: "file-size",
    message: `lists ${path}, which is gone: take it off the list`,
  }));
}

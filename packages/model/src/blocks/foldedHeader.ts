/**
 * @module
 * What a collapsed note's header says (collapsible-cards.md, ADR-0159, #770): a title that names
 * the note even when nobody gave it one, and the answer the note would tell you at a glance. Pure
 * functions of the note's title, text and results, in the model's blocks entry so the canvas's
 * header and the app's card read the same rule, each only when those change.
 *
 * The title is the note's own title; else its first heading; else its first line with something
 * to read on it, cut at 80 characters; else nothing, which the kit draws as "Untitled note". The
 * summary is left to the kit's Total when the note has a `Total:` line, else it is the last result
 * the note worked out, else nothing, which the kit draws as a count of the note's lines.
 *
 * ```mermaid
 * flowchart LR
 *   T["Own title"] -->|empty| H["First heading"] -->|none| L["First line, 80 characters"] -->|none| U["Untitled note"]
 *   S["Total: line"] -->|none| R["Last result"] -->|none| C["N lines"]
 * ```
 */
import type { ExportLineResult } from "./exportParts.ts";

/**
 * The most characters a title or a summary taken from the note's text keeps.
 */
export const FOLDED_TEXT_LIMIT = 80;

/**
 * Characters that draw nothing or turn the text around them: zero-width spaces and joiners, the
 * byte order mark, word joiners and the direction marks, embeddings, overrides and isolates. A
 * title taken from the text drops them, so it never reads as empty space or runs backwards.
 */
const UNSEEN = /[\u00AD\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/gu;

/**
 * The lines read for a title: the first few hundred, each looked at only as far as a title needs,
 * so a note of a million characters costs no more than a short one.
 */
const LINES_READ = 400;

/**
 * `text` with what draws nothing taken out, its spaces run together, cut at `limit` characters
 * without splitting a character made of two code units.
 */
export function shownText(text: string, limit: number = FOLDED_TEXT_LIMIT): string {
  // A look a few times longer than the limit is enough: what is taken out only shortens it.
  const head = text.slice(0, limit * 8).replace(UNSEEN, "").replace(/\s+/g, " ").trim();
  return Array.from(head).slice(0, limit).join("").trim();
}

/**
 * The title a collapsed note shows: its own title when it has one to read, else its first
 * heading, else its first line with something to read on it, cut at 80 characters; empty when
 * the note has none of these, which the kit draws as "Untitled note".
 */
export function foldedTitle(title: string, text: string): string {
  if (shownText(title, Number.MAX_SAFE_INTEGER) !== "") return title;
  let firstLine = "";
  let lines = 0;
  // Walk the lines without splitting the whole text: the first heading wins over any line.
  for (let start = 0; start <= text.length && lines < LINES_READ; lines += 1) {
    const end = text.indexOf("\n", start);
    const line = text
      .slice(start, end === -1 ? text.length : Math.min(end, start + 1_000))
      .replace(/\r$/, "");
    const heading = /^\s*#+\s*([^]*)$/.exec(line);
    const shown = shownText(heading?.[1] ?? line);
    if (heading !== null && shown !== "") return shown;
    if (firstLine === "" && heading === null) firstLine = shown;
    if (end === -1) break;
    start = end + 1;
  }
  return firstLine;
}

/**
 * The answer a collapsed note shows on its header's right when it has no Total: the last result
 * it worked out, cut at 80 characters, or undefined for a note with none, which the kit draws as a
 * count of its lines. A line the engine refused is not an answer.
 */
export function foldedSummary(results: readonly ExportLineResult[]): string | undefined {
  let last: ExportLineResult | undefined;
  for (const result of results) {
    if (result.error || !Number.isSafeInteger(result.line)) continue;
    if (last === undefined || result.line > last.line) last = result;
  }
  if (last === undefined) return undefined;
  const shown = shownText(last.text);
  return shown === "" ? undefined : shown;
}

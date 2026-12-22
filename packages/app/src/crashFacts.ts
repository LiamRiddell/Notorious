/**
 * @module
 * What is known about a crash, and the words the crash screen and its Details make of it (#1282).
 * Today the window knows the version and a time (the core failing, or the session marker of a
 * session that ended without a clean exit); the crash log (#1272) adds the part that stopped, how
 * often it happened and the stack. Every field but the version is optional, and a row or card
 * without its data is left out.
 *
 * Every text from outside is cleaned before it is shown or copied: bidirectional and control
 * characters go (so a stack cannot read backwards), paths under a home folder are shortened to
 * `~`, and each field is cut to its limit. The address "Tell us on GitHub" opens carries only the
 * version, never the crash log or anything from a vault.
 *
 * ```mermaid
 * flowchart LR
 *   FACTS["CrashFacts: version, when, part, often, technical"] --> CLEAN["cleaned and cut"]
 *   CLEAN --> ROWS["crashRows: the rows with data"]
 *   CLEAN --> REPORT["crashReportText: Copy report"]
 *   FACTS --> REPEAT["keepsHappening: 2 today or 3 in 7 days"]
 *   FACTS --> ISSUE["issueAddress: the version only"]
 * ```
 */
import type { Translate } from "./language.ts";
import type { MessageId } from "./messages/english.ts";
import type { CrashLogRead } from "@notorious/protocol/crashLog";

/**
 * Where "Tell us on GitHub" opens a new issue.
 */
export const ISSUE_ADDRESS = "https://github.com/LiamRiddell/Notorious/issues/new";

/**
 * The longest technical text (message and stack) shown and copied, in characters.
 */
export const MAX_TECHNICAL = 20_000;

/**
 * The longest short field (the part, the platform), in characters.
 */
export const MAX_FIELD = 200;

/**
 * How many crashes the crash log holds, this one included: today, in the last 7 days and in the
 * last 30.
 */
export interface CrashOften {
  readonly today: number;
  readonly week: number;
  readonly month: number;
}

/**
 * What is known about one crash. `part` is one of the app's parts (`core`, `board-worker`,
 * `page` and the rest), said for a person, or any other text, shown as it is once cleaned.
 */
export interface CrashFacts {
  readonly version: string;
  readonly when?: string | undefined;
  readonly part?: string | undefined;
  /**
   * The registered error code of the crash, when the log gave one.
   */
  readonly code?: string | undefined;
  readonly platform?: string | undefined;
  readonly often?: CrashOften | undefined;
  readonly technical?: string | undefined;
}

/**
 * Where the crash screens read the local crash log (#1272): `read` asks the core for
 * `app.crash.read` and `clear` for `app.crash.clear`, each answering the log read through its
 * schema, or rejecting. Keep one source across draws: a new one is read again.
 */
export interface CrashLogSource {
  readonly read: () => Promise<CrashLogRead>;
  readonly clear?: (() => Promise<CrashLogRead>) | undefined;
}

/**
 * How the crash screens say things: the translate function of the language shown, and the way it
 * writes a time. They are handed in, since the screens are in the page's second script (ADR-0167
 * addendum of #1282), which holds no translator of its own.
 */
export interface CrashWords {
  readonly say: Translate;
  readonly dateTime: (time: number) => string;
}

/**
 * The checks on the crash screen, each drawn only when true: the work is saved, the crash was
 * handled (once the crash log has the entry) and a report is on this computer.
 */
export interface CrashDone {
  readonly saved?: boolean | undefined;
  readonly handled?: boolean | undefined;
  readonly report?: boolean | undefined;
}

// The bidirectional marks, embeddings, overrides and isolates.
const BIDI = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
// A Windows home folder (C:\Users\name or C:/Users/name, the name may hold spaces) and a macOS or
// Linux one.
const WINDOWS_HOME = /[a-z]:[\\/]+users[\\/]+[^\\/:"'()<>\r\n]+/gi;
const POSIX_HOME = /(?<![\w.-])\/(?:Users|home)\/[^/\s:"'()<>]+/g;

/**
 * `text` with paths under any home folder shortened to `~`, so a report names no person.
 */
export function shortenHome(text: string): string {
  return text.replace(WINDOWS_HOME, "~").replace(POSIX_HOME, "~");
}

/**
 * Whether a character is kept: a tab, a line break or anything that is not a control character.
 */
function shown(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return code === 9 || code === 10 || (code >= 32 && (code < 127 || code > 159));
}

/**
 * `text` without bidirectional or control characters (tabs and line breaks stay), cut to `max`
 * characters with an ellipsis, home folders shortened. Anything but a string is empty.
 */
export function cleanText(text: unknown, max: number): string {
  if (typeof text !== "string") return "";
  const kept = [...shortenHome([...text.replace(BIDI, "")].filter(shown).join("")).trim()];
  return kept.length > max ? `${kept.slice(0, max - 1).join("")}…` : kept.join("");
}

/**
 * A count read safely: a whole number from 0 up, held at 9,999; anything else is 0.
 */
function countOf(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? Math.min(value, 9_999)
    : 0;
}

/**
 * When the crash keeps repeating (2 or more today, or 3 or more in the last 7 days), the count
 * and its span; otherwise null.
 */
export function keepsHappening(
  often: CrashOften | undefined,
): { readonly count: number; readonly span: "today" | "week" } | null {
  const today = countOf(often?.today);
  if (today >= 2) return { count: today, span: "today" };
  const week = countOf(often?.week);
  return week >= 3 ? { count: week, span: "week" } : null;
}

/**
 * How often, in the shortest true phrase ("3rd time today", "2nd time this week", "First time in
 * 30 days"), or null when the log gave no counts.
 */
export function howOften(often: CrashOften | undefined, say: Translate): string | null {
  const [today, week, month] = [countOf(often?.today), countOf(often?.week), countOf(often?.month)];
  if (today >= 2) return say("crash.oftenToday", { count: today });
  if (week >= 2) return say("crash.oftenWeek", { count: week });
  if (month >= 2) return say("crash.oftenMonth", { count: month });
  return month === 1 || week === 1 || today === 1 ? say("crash.oftenFirst") : null;
}

/**
 * The part that stopped, said for a person; a part the app does not know is shown cleaned.
 */
export function partName(part: string | undefined, say: Translate): string {
  const key = typeof part === "string" && Object.hasOwn(PART_WORDS, part)
    ? PART_WORDS[part]
    : undefined;
  return key === undefined ? cleanText(part, MAX_FIELD) : say(key);
}

/**
 * The catalog key that says each part of the app for a person.
 */
const PART_WORDS: Readonly<Record<string, MessageId>> = {
  "core": "crash.partCore",
  "page": "crash.partPage",
  "process": "crash.partProcess",
  "board-worker": "crash.partBoardWorker",
  "content-worker": "crash.partContentWorker",
  "vault-worker": "crash.partVaultWorker",
  "solve-worker": "crash.partSolveWorker",
  "search-worker": "crash.partSearchWorker",
  "history-worker": "crash.partHistoryWorker",
  "region": "crash.partRegion",
  "shell": "crash.partShell",
  "agent": "crash.partAgent",
};

/**
 * The catalog key of the words for the codes that have some of their own: what Code Mode did
 * when it stopped a script (ADR-0490).
 */
const CODE_WORDS: Readonly<Record<string, MessageId>> = {
  "codemode.killed": "error.codemode.killed",
  "codemode.isolate": "error.codemode.isolate",
  "codemode.pausing": "error.codemode.pausing",
};

/**
 * What a crash's code means for a person, or empty when the code has no words of its own.
 */
export function codeMeaning(code: string | undefined, say: Translate): string {
  const key = typeof code === "string" && Object.hasOwn(CODE_WORDS, code)
    ? CODE_WORDS[code]
    : undefined;
  return key === undefined ? "" : say(key);
}

/**
 * The version when it reads as one (a digit first: "0.7.0", "0.8.0-beta.1"), or empty.
 */
export function cleanVersion(version: unknown): string {
  return typeof version === "string" && /^[0-9][0-9A-Za-z.+-]{0,39}$/.test(version) ? version : "";
}

/**
 * "Notorious 0.7.0", with " on Windows 11 (26200)" when the platform is known; empty without a
 * version.
 */
function versionLine(facts: CrashFacts, say: Translate): string {
  const version = cleanVersion(facts.version);
  if (version === "") return "";
  const platform = cleanText(facts.platform, MAX_FIELD);
  return platform === ""
    ? say("crash.version", { version })
    : say("crash.versionOn", { version, platform });
}

/**
 * The time, written for the language by `dateTime`, or empty when it is not a time.
 */
function whenLine(when: string | undefined, dateTime: (time: number) => string): string {
  const time = typeof when === "string" ? Date.parse(when) : Number.NaN;
  return Number.isNaN(time) ? "" : dateTime(time);
}

/**
 * Details' rows, What stopped, How often, When and Version, each with its value; a row without
 * data is left out.
 */
export function crashRows(
  facts: CrashFacts,
  words: CrashWords,
): readonly (readonly [string, string])[] {
  const { say } = words;
  const rows: (readonly [string, string])[] = [
    [say("crash.whatStopped"), partName(facts.part, say)],
    [say("crash.whatItMeans"), codeMeaning(facts.code, say)],
    [say("crash.howOften"), howOften(facts.often, say) ?? ""],
    [say("crash.when"), whenLine(facts.when, words.dateTime)],
    [say("crash.versionLabel"), versionLine(facts, say)],
  ];
  return rows.filter(([, value]) => value !== "");
}

/**
 * The message and stack, cleaned and cut, or empty.
 */
export function technicalText(facts: CrashFacts): string {
  return cleanText(facts.technical, MAX_TECHNICAL);
}

/**
 * Everything Details shows, as text for Copy report: the title, the rows, the note that nothing
 * was sent, and the technical details.
 */
export function crashReportText(facts: CrashFacts, words: CrashWords): string {
  const { say } = words;
  const technical = technicalText(facts);
  return [
    say("crash.whatHappened"),
    ...crashRows(facts, words).map(([label, value]) => `${label}: ${value}`),
    say("crash.privacy"),
    ...(technical === "" ? [] : ["", say("crash.technical"), technical]),
  ].join("\n");
}

/**
 * The new issue's address, its title naming the version alone. Nothing from the crash log or a
 * vault goes in it; the person pastes Copy report themselves.
 */
export function issueAddress(version: string, say: Translate): string {
  const clean = cleanVersion(version);
  const title = clean === "" ? say("crash.title") : say("crash.issueTitle", { version: clean });
  return `${ISSUE_ADDRESS}?title=${encodeURIComponent(title)}`;
}

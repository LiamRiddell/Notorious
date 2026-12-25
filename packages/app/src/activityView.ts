/**
 * @module
 * What the board's Activity panel says (#453, ADR-0191), without React: the vault's activity
 * entries as the log's rows (who changed what, bursts grouped, a divider for each day), each
 * agent's thread with where its work stands, and the filters. Everything here reads values the
 * Core API's `activity.list` already validated; a name is still cleaned before it is drawn, since
 * a writer chooses it, and every lookup goes through a `Map` so a name like `constructor` or
 * `__proto__` is only ever text.
 *
 * ```mermaid
 * flowchart LR
 *   LISTED["activity.list: entries, threads, states"] --> FILTER["filterEntries"]
 *   FILTER --> ROWS["logRows: bursts grouped, days divided, oldest first"]
 *   LISTED --> THREADS["threadRows: state, Accept and Discard offered while open"]
 *   ROWS --> PANEL["The Activity panel"]
 *   THREADS --> PANEL
 * ```
 */
import type { ChangeCounts, THREAD_STATES } from "@notorious/protocol";
import { plainText } from "./boardMirror.ts";
import { formatsFor, translate } from "./language.ts";

/**
 * Where a thread's work stands: open, accepted or discarded.
 */
export type ThreadState = (typeof THREAD_STATES)[number];

/**
 * One committed change as the activity log lists it: the fields of `activity.list` the panel
 * reads.
 */
export interface LogEntry {
  readonly id: number;
  readonly board: string;
  readonly at: number;
  readonly author:
    | { readonly kind: "person" | "agent"; readonly name: string }
    | null;
  readonly thread: string | null;
  readonly note: string | null;
  readonly blocks: readonly string[];
  readonly counts: ChangeCounts;
}

/**
 * Where one thread's work stands, as `activity.list` reports it.
 */
export interface ThreadStanding {
  readonly thread: string;
  readonly state: ThreadState;
  readonly stateAt: number | null;
}

/**
 * Which entries the log shows: everyone, people, agents, or one thread.
 */
export type LogFilter =
  | { readonly kind: "everyone" }
  | { readonly kind: "people" }
  | { readonly kind: "agents" }
  | { readonly kind: "thread"; readonly thread: string };

/**
 * One row of the log, oldest first: a day divider, one change, or a burst of changes by the same
 * writer close together.
 */
export type LogRow =
  | { readonly kind: "day"; readonly key: string; readonly text: string }
  | {
    readonly kind: "change" | "burst";
    readonly key: string;
    readonly author: Writer;
    readonly text: string;
    readonly time: string;
    readonly title: string;
    /**
     * The entries behind the row, the newest first, so a click goes to the newest change.
     */
    readonly entries: readonly LogEntry[];
    /**
     * The board's blocks the row's changes touched, without repeats and at most MAX_GO_THERE.
     */
    readonly blocks: readonly string[];
  };

/**
 * A writer as the log draws them.
 */
export interface Writer {
  readonly name: string;
  readonly kind: "person" | "agent" | "board";
  readonly tone: Tone;
}

/**
 * The kit's avatar tones the log uses.
 */
export type Tone =
  | "signal"
  | "amber"
  | "green"
  | "blue"
  | "violet"
  | "pink"
  | "red";

/**
 * Changes by one writer less than this far apart (ms) read as one burst.
 */
export const BURST_GAP_MS = 60_000;

/**
 * The most blocks one row's "Go there" selects.
 */
export const MAX_GO_THERE = 200;

/**
 * The longest writer name the log draws, in characters.
 */
export const WRITER_NAME_MAX = 48;

/**
 * The zero-width characters, which draw nothing and so could make two names look alike.
 */
const ZERO_WIDTH = /[\u200b-\u200d\u2060]/g;

const PERSON_TONES: readonly Tone[] = [
  "signal",
  "blue",
  "green",
  "amber",
  "pink",
];
const AGENT_TONES: readonly Tone[] = ["violet", "red", "amber", "green"];

/**
 * A name as the log draws it: control, zero-width and direction-changing characters out, spaces
 * collapsed, a lone half of a character pair replaced, at most WRITER_NAME_MAX letters, and the
 * fallback for a name with nothing left.
 */
export function cleanName(name: unknown, fallback?: string): string {
  const text = typeof name === "string" ? name.toWellFormed().replace(ZERO_WIDTH, "") : "";
  return plainText(text, WRITER_NAME_MAX) || (fallback ?? translate("act.someone"));
}

/**
 * A stable whole number from a string, so a writer keeps their tone. A plain loop, no lookup by
 * name.
 */
function hashOf(text: string): number {
  let hash = 0;
  for (const char of text) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return hash;
}

/**
 * The writer an entry names: a person or an agent in a tone fixed by their name, or the board
 * itself for a change with no writer (a migration).
 */
export function writerOf(author: LogEntry["author"]): Writer {
  if (author === null) {
    return { name: translate("act.board"), kind: "board", tone: "signal" };
  }
  const tones = author.kind === "agent" ? AGENT_TONES : PERSON_TONES;
  const name = cleanName(
    author.name,
    translate(author.kind === "agent" ? "act.agent" : "act.someone"),
  );
  return {
    name,
    kind: author.kind,
    tone: tones[hashOf(name) % tones.length] ?? "signal",
  };
}

/**
 * The entries `filter` keeps, in their order.
 */
export function filterEntries(
  entries: readonly LogEntry[],
  filter: LogFilter,
): readonly LogEntry[] {
  switch (filter.kind) {
    case "everyone":
      return entries;
    case "people":
      return entries.filter((entry) => entry.author?.kind === "person");
    case "agents":
      return entries.filter((entry) => entry.author?.kind === "agent");
    case "thread":
      return entries.filter((entry) => entry.thread === filter.thread);
  }
}

/**
 * "block" or "blocks" after a count, with thousands separated.
 */
export function blocksPhrase(count: number): string {
  return translate("act.blocks", { n: count });
}

/**
 * Several phrases as one, "added 4 blocks and deleted 1 block" in English. One phrase is itself:
 * a formatter is made each time one is asked for, and most changes do one thing.
 */
function joined(phrases: readonly string[]): string {
  return phrases.length === 1 ? phrases[0] ?? "" : formatsFor().list(phrases);
}

/**
 * What a change did, "added 2 blocks and deleted 1 line": what it added, then changed, then
 * deleted, leaving out what it did not do. A change that reached no block and no line, such as a
 * new background, changed the board.
 */
export function countsText(counts: ChangeCounts): string {
  const { blocks, connectors } = counts;
  const done = [
    { key: "act.added", blocks: blocks.added, lines: connectors.added },
    { key: "act.changed", blocks: blocks.changed, lines: connectors.changed },
    { key: "act.deleted", blocks: blocks.removed, lines: connectors.removed },
  ] as const;
  const phrases = done.flatMap((one) => {
    const things = [
      ...(one.blocks > 0 ? [blocksPhrase(one.blocks)] : []),
      ...(one.lines > 0 ? [translate("act.lines", { n: one.lines })] : []),
    ];
    return things.length === 0 ? [] : [translate(one.key, { things: joined(things) })];
  });
  return phrases.length === 0 ? translate("act.changedBoard") : joined(phrases);
}

/**
 * The counts of several changes added up.
 */
function countsOf(entries: readonly LogEntry[]): ChangeCounts {
  const blocks = { added: 0, changed: 0, removed: 0 };
  const connectors = { added: 0, changed: 0, removed: 0 };
  for (const { counts } of entries) {
    blocks.added += counts.blocks.added;
    blocks.changed += counts.blocks.changed;
    blocks.removed += counts.blocks.removed;
    connectors.added += counts.connectors.added;
    connectors.changed += counts.connectors.changed;
    connectors.removed += counts.connectors.removed;
  }
  return { blocks, connectors };
}

/**
 * What one change says after its writer's name: its note, cleaned, else what it added, changed
 * and deleted.
 */
export function changeText(entry: Pick<LogEntry, "note" | "counts">): string {
  const note = plainText(entry.note, 160);
  if (note !== "") return note;
  return countsText(entry.counts);
}

/**
 * The clock time of `at` in the language shown, "2:32 PM" in English, in UTC when `utc` (tests)
 * or the device's zone.
 */
export function clockOf(at: number, utc = false): string {
  if (!Number.isFinite(new Date(at).getTime())) return "";
  return formatsFor(utc ? "UTC" : undefined).time(at, "short");
}

/**
 * The full date and time of `at` for a tooltip, "Oct 4, 2026, 2:32:05 PM" in English.
 */
export function stampOf(at: number, utc = false): string {
  if (!Number.isFinite(new Date(at).getTime())) return "";
  return formatsFor(utc ? "UTC" : undefined).dateTime(at, "medium", "medium");
}

/**
 * The calendar day of `at` as a number of days since 1970, in UTC when `utc` or the device's
 * zone, or null for a time that is not one. Plain date arithmetic, no formatter, so the log finds
 * its day dividers among 10,000 entries in well under a millisecond.
 */
export function calendarDay(at: number, utc: boolean): number | null {
  // A time a date can hold: finite and within 8.64e15 ms of 1970, as Date reads it.
  if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) return null;
  // The device's zone moves the time by its offset on that day; UTC moves it by nothing.
  const offset = utc ? 0 : new Date(at).getTimezoneOffset() * 60_000;
  return Math.floor((at - offset) / 86_400_000);
}

/**
 * The whole days between the calendar day of `at` and that of `now`.
 */
function daysAgo(at: number, now: number, utc: boolean): number {
  return (calendarDay(now, utc) ?? 0) - (calendarDay(at, utc) ?? 0);
}

/**
 * A day divider's label: "Today", "Yesterday", or the date ("Oct 4, 2026" in English).
 */
export function dayLabel(at: number, now: number, utc = false): string {
  const ago = daysAgo(at, now, utc);
  if (ago === 0) return translate("act.today");
  if (ago === 1) return translate("act.yesterday");
  return Number.isFinite(at) ? formatsFor(utc ? "UTC" : undefined).date(at, "medium") : "";
}

/**
 * Whether `entry` continues the burst `last` began: the same writer, board and thread, and
 * close enough in time.
 */
function continues(last: LogEntry, entry: LogEntry): boolean {
  return last.board === entry.board && last.thread === entry.thread &&
    last.author?.kind === entry.author?.kind &&
    last.author?.name === entry.author?.name &&
    Math.abs(entry.at - last.at) <= BURST_GAP_MS;
}

/**
 * Groups entries (oldest first) into runs by the same writer, close together.
 */
export function groupBursts(oldestFirst: readonly LogEntry[]): LogEntry[][] {
  const groups: LogEntry[][] = [];
  for (const entry of oldestFirst) {
    const group = groups[groups.length - 1];
    const last = group?.[group.length - 1];
    if (group !== undefined && last !== undefined && continues(last, entry)) {
      group.push(entry);
    } else groups.push([entry]);
  }
  return groups;
}

/**
 * The block ids a group touched, newest change first, without repeats, at most MAX_GO_THERE.
 */
function blocksOf(newestFirst: readonly LogEntry[]): string[] {
  const seen = new Set<string>();
  for (const entry of newestFirst) {
    for (const block of entry.blocks) {
      if (seen.size >= MAX_GO_THERE) return [...seen];
      seen.add(block);
    }
  }
  return [...seen];
}

/**
 * One group as a row: a change, or a burst saying how many changes it holds and what they did. Its
 * words, times, entries and blocks are worked out when they are first read, so a log of 10,000
 * entries is grouped without writing a time for any row the panel never draws (#1446); a class,
 * whose getters live once on its prototype, is made far faster than an object with getters of
 * its own.
 */
class EntryRow {
  readonly kind: "change" | "burst";
  readonly key: string;
  readonly author: Writer;
  readonly #group: readonly LogEntry[];
  readonly #utc: boolean;
  #newestFirst: readonly LogEntry[] | null = null;
  #blocks: readonly string[] | null = null;

  constructor(group: readonly LogEntry[], first: LogEntry, utc: boolean, author: Writer) {
    this.kind = group.length > 1 ? "burst" : "change";
    this.key = `entry-${first.id}`;
    this.author = author;
    this.#group = group;
    this.#utc = utc;
  }

  /**
   * What the row says after its writer's name.
   */
  get text(): string {
    const first = this.#group[0];
    if (this.kind === "change" && first !== undefined) return changeText(first);
    const what = countsText(countsOf(this.#group));
    return translate("act.burst", { n: this.#group.length, what });
  }

  /**
   * The clock time of its newest change.
   */
  get time(): string {
    return clockOf(this.entries[0]?.at ?? Number.NaN, this.#utc);
  }

  /**
   * The full date and time of its newest change.
   */
  get title(): string {
    return stampOf(this.entries[0]?.at ?? Number.NaN, this.#utc);
  }

  /**
   * The entries behind the row, the newest first.
   */
  get entries(): readonly LogEntry[] {
    this.#newestFirst ??= [...this.#group].reverse();
    return this.#newestFirst;
  }

  /**
   * The blocks its changes touched, newest first, without repeats, at most MAX_GO_THERE.
   */
  get blocks(): readonly string[] {
    this.#blocks ??= blocksOf(this.entries);
    return this.#blocks;
  }
}

/**
 * A day divider, its label ("Today", "Yesterday", a date) written against `now` when read.
 */
class DayRow {
  readonly kind = "day";
  readonly key: string;
  readonly #at: number;
  readonly #now: number;
  readonly #utc: boolean;

  constructor(key: string, at: number, now: number, utc: boolean) {
    this.key = key;
    this.#at = at;
    this.#now = now;
    this.#utc = utc;
  }

  /**
   * The divider's label.
   */
  get text(): string {
    return dayLabel(this.#at, this.#now, this.#utc);
  }
}

/**
 * The log's rows, oldest first (the newest sits at the bottom, as in a chat room): a divider
 * for each day, then that day's changes with bursts grouped. `entries` come as `activity.list`
 * answers them, newest first. A divider's label ("Today", "Yesterday", a date) is written when
 * it is read, against `now`.
 */
export function logRows(
  entries: readonly LogEntry[],
  now: number,
  utc = false,
): readonly LogRow[] {
  const oldestFirst = [...entries].reverse();
  const rows: LogRow[] = [];
  const writer = keptWriters();
  const seen = new Map<string, number>();
  let day: number | null | undefined;
  for (const group of groupBursts(oldestFirst)) {
    const first = group[0];
    if (first === undefined) continue;
    const today = calendarDay(first.at, utc);
    if (today !== day) {
      day = today;
      // Keyed by its day, so the divider keeps its key when earlier entries join that day; a day
      // met again (a clock set back) gets the next key of its own.
      const name = `day-${today ?? "none"}`;
      const times = seen.get(name) ?? 0;
      seen.set(name, times + 1);
      rows.push(new DayRow(times === 0 ? name : `${name}-${times}`, first.at, now, utc));
    }
    rows.push(new EntryRow(group, first, utc, writer(first.author)));
  }
  return rows;
}

/**
 * `writerOf`, keeping each writer it made by kind and name, so a log where a few writers made
 * thousands of changes cleans each name once.
 */
function keptWriters(): (author: LogEntry["author"]) => Writer {
  const kept = new Map<string, Writer>();
  return (author) => {
    const key = author === null ? "" : `${author.kind}\u0000${author.name}`;
    const known = kept.get(key);
    if (known !== undefined) return known;
    const made = writerOf(author);
    kept.set(key, made);
    return made;
  };
}

/**
 * One agent's thread in the panel: who works in it, where its work stands, and what is offered.
 */
export interface ThreadRow {
  readonly thread: string;
  readonly author: Writer;
  readonly state: ThreadState;
  readonly changes: number;
  readonly lastAt: number;
  readonly summary: string;
  /**
   * Accept and Discard are offered only while the thread is open; a thread decided on another
   * device arrives here as accepted or discarded and offers neither.
   */
  readonly decidable: boolean;
}

/**
 * The words for where a thread's work stands.
 */
export function stateWords(state: ThreadState): string {
  switch (state) {
    case "open":
      return translate("act.waiting");
    case "accepted":
      return translate("act.accepted");
    case "discarded":
      return translate("act.discarded");
  }
}

/**
 * The threads the listed entries mention, most recent first, each with its standing. A thread
 * the standings do not mention reads as open, which the core would then refuse to decide again
 * if it was not.
 */
export function threadRows(
  entries: readonly LogEntry[],
  standings: readonly ThreadStanding[],
): readonly ThreadRow[] {
  // Index the standings by thread, then fold the entries into one row for each thread.
  const states = new Map<string, ThreadState>();
  for (const standing of standings) states.set(standing.thread, standing.state);
  const rows = new Map<
    string,
    { author: LogEntry["author"]; changes: number; lastAt: number }
  >();
  for (const entry of entries) {
    if (entry.thread === null) continue;
    const row = rows.get(entry.thread);
    if (row === undefined) {
      rows.set(entry.thread, {
        author: entry.author,
        changes: 1,
        lastAt: entry.at,
      });
    } else {
      row.changes++;
      row.lastAt = Math.max(row.lastAt, entry.at);
    }
  }
  return [...rows.entries()]
    .sort((one, other) => other[1].lastAt - one[1].lastAt)
    .map(([thread, row]) => {
      const state = states.get(thread) ?? "open";
      return {
        thread,
        author: writerOf(row.author),
        state,
        changes: row.changes,
        lastAt: row.lastAt,
        summary: translate("act.changes", { n: row.changes }),
        decidable: state === "open",
      };
    });
}

/**
 * The line the empty log shows.
 */
export function emptyActivity(): string {
  return translate("act.empty");
}

/**
 * Why a thread could not be decided, in words a person can act on. The core's reason is read as
 * text and cleaned; nothing else of the error shows.
 */
export function decisionRefusal(
  error: unknown,
  verb: "accept" | "discard",
): string {
  const reason = error instanceof Error ? plainText(error.message, 200) : "";
  return reason === "" ? translate("act.refuse", { verb }) : reason;
}

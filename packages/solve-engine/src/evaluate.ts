/**
 * @module
 * Working out a note with Solve Engine: every line is read with the lines before it, so a
 * line can use a name an earlier line defined (`flights = 2 * 640 GBP`, then
 * `flights + hotel`). A line Solve cannot read is most often prose, so it has no result
 * rather than an error, and so is a line it reads only as a quoted sentence or a number lifted
 * out of words (`calculation.ts`, ADR-0674); a line Solve reads as a calculation but cannot
 * answer (a rate it has no data for) is marked as an error.
 *
 * The engine never reaches the network (ADR-0017, ADR-0073): money converts through the rates
 * the core hands the worker, an answer through rates fetched more than a day ago says which
 * day they are from, and a conversion with no rates says why in plain words.
 */
import { withoutListMarkers } from "@notorious/model/blocks";
import { createEngine, type ExpressionEngine, type Value } from "solve-engine";
import { formatValue } from "solve-engine/format";
import { boolean, type Infer, list, number, object, text } from "@notorious/validation";
import { withoutProse } from "./calculation.ts";
import {
  NO_RATES,
  RATES_PROVIDER,
  ratesAreOld,
  ratesDayLabel,
  type RatesState,
} from "./exchangeRates.ts";
import type { RateBook } from "./rateBook.ts";

/**
 * The longest note the engine is given; past it, the rest has no results.
 */
export const MAX_NOTE_TEXT = 100_000;

/**
 * The longest result shown for one line, and for a note's Total.
 */
export const MAX_RESULT_TEXT = 200;

/**
 * The result of one line of a note: the line, counted from 0, the result as shown, and
 * whether it is an error.
 */
const NOTE_LINE = object({
  line: number({ min: 0, max: MAX_NOTE_TEXT, whole: true }),
  text: text({ max: MAX_RESULT_TEXT }),
  error: boolean(),
});

/**
 * The results of a note's lines, as a Solve worker answers them: at most one per line.
 */
export const NOTE_LINES = list(NOTE_LINE, { max: MAX_NOTE_TEXT + 1 });

/**
 * The result of one line of a note.
 */
export type NoteLine = Infer<typeof NOTE_LINE>;

/**
 * A note worked out: its lines' results, and its Total when it has one (ADR-0163).
 */
export interface NoteWorkedOut {
  readonly lines: readonly NoteLine[];
  readonly total?: string;
}

/**
 * Makes an engine for working out notes, with live data switched off: it never starts a
 * request, so a line that needs one answers at once instead of waiting forever.
 *
 * A day named by its relation to today (`today`, `tomorrow`, `next friday`, `3 days ago`, the
 * count in `days until`) starts at local midnight, so `today + 3 weeks` shows as a date and
 * `days until 25 december` is a whole number of days (#448). `now` and a span shorter than a
 * day (`2 hours ago`, `hours until 5pm`) keep the clock. The engine's default is the same; the
 * note says it, so a later default never changes what a note shows.
 */
export function makeEngine(): ExpressionEngine {
  return createEngine({
    config: { network: { enabled: false }, date: { relativeDays: "midnight" } },
  });
}

/**
 * The error code Solve Engine gives a line that needed the network.
 */
const NETWORK_DISABLED = "NETWORK_DISABLED";

/**
 * How Solve Engine starts the message of a conversion it had no rate for.
 */
const NO_RATE_FOR = /^No exchange rate for ([A-Z]{3,5}) to ([A-Z]{3,5})\b/;

/**
 * What a line that needed the network says, in place of the engine's own words, which name
 * a setting of the engine the person never sees.
 */
export function offlineMessage(message: string, state: RatesState): string {
  const pair = NO_RATE_FOR.exec(message);
  if (pair === null) return "Live data is not available in notes";
  if (state.rates !== null) return `No saved rate for ${pair[1]} to ${pair[2]}`;
  // Held back for this build there is no setting to turn on, and nothing is downloaded.
  if (state.unavailable === true) {
    return "No exchange rates yet: conversions need them and they are not available in this version";
  }
  return state.allowed
    ? "No exchange rates yet: they download when this computer is online"
    : "No exchange rates yet: turn on exchange rates in Settings";
}

/**
 * The words after an answer that used the saved rates when they are more than a day old, such
 * as ` (rates from Oct 2)`; otherwise nothing.
 */
export function ratesNote(result: Value, state: RatesState, now: number): string {
  const rates = state.rates;
  if (rates === null || !ratesAreOld(rates, now)) return "";
  const used = result.sources?.some((source) => source.provider === RATES_PROVIDER) ?? false;
  return used ? ` (rates from ${ratesDayLabel(rates, now)})` : "";
}

/**
 * A result as the note's card shows it: Solve writes "= 48", the card "48", followed by the day
 * of the saved rates it used when they are old, and at most MAX_RESULT_TEXT long.
 */
export function shownText(result: Value, state: RatesState, now: number): string {
  const shown = formatValue(result).replace(/^=\s*/, "");
  const note = ratesNote(result, state, now);
  return `${shown.slice(0, MAX_RESULT_TEXT - note.length)}${note}`.toWellFormed();
}

/**
 * One line's result as the note's card shows it.
 */
function shownLine(result: Value, line: number, state: RatesState, now: number): NoteLine {
  if (result.isError() && result.errorCode === NETWORK_DISABLED) {
    return { line, text: offlineMessage(result.errorMessage ?? "", state), error: true };
  }
  return { line, text: shownText(result, state, now), error: result.isError() };
}

/**
 * One line of a note as Solve Engine read it.
 */
export type ParsedNoteLine = ReturnType<ExpressionEngine["parseDocument"]>["lines"][number];

/**
 * A note read by `engine` with the rates in `book` (none when it is null): its lines as Solve
 * read them, and the rates they were worked out with.
 */
export function parseNote(
  engine: ExpressionEngine,
  text: string,
  book: RateBook | null = null,
): { readonly parsed: readonly ParsedNoteLine[]; readonly state: RatesState } {
  book?.prime();
  const state = book?.state ?? NO_RATES;
  // A list marker starts a line, as the note draws it (#170): `- 2 + 3` is worked out as 5.
  const read = withoutListMarkers(text.slice(0, MAX_NOTE_TEXT));
  // Only a line Solve truly calculates keeps its result; the rest is prose (#3938).
  return { parsed: withoutProse(engine, read, engine.parseDocument(read).lines), state };
}

/**
 * The results of every line of `parsed` that has one, as the note's card shows them, worked
 * out with the rates in `state` as of `now`.
 */
export function shownLines(
  parsed: readonly ParsedNoteLine[],
  state: RatesState,
  now: number,
): NoteLine[] {
  const lines: NoteLine[] = [];
  for (const line of parsed) {
    const result = line.result;
    if (result === null || result.isPending()) continue;
    // Solve numbers lines from 1; a note's lines count from 0.
    lines.push(shownLine(result, line.lineNumber - 1, state, now));
  }
  return lines;
}

/**
 * The results of every line of `text` that has one, worked out with `engine` and the rates
 * in `book` (none when it is null), as of `now`. A Markdown list marker at a line's start is read
 * as the start of the line.
 */
export function evaluateNote(
  engine: ExpressionEngine,
  text: string,
  book: RateBook | null = null,
  now: number = Date.now(),
): NoteLine[] {
  const { parsed, state } = parseNote(engine, text, book);
  return shownLines(parsed, state, now);
}

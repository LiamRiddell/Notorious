/**
 * @module
 * A note's Total, worked out by its Solve worker (ADR-0163): when every line Solve answered is
 * an amount with a unit and the amounts can be added (lengths with lengths, pounds with
 * pounds), the Total is their sum, written in the first line's unit (`2 km` and `300 m` make
 * `2.30 km`). Solve Engine adds them, so only units it can add make a Total, and a currency is
 * converted only with the rates the worker holds.
 *
 * A note has no Total when adding its lines would not be honest:
 * - a line labeled `Total:` already says what the note's Total is;
 * - a line uses a name the note defines (`flights + hotel`, `x += 1 km`, `flight cost * 2`), so
 *   its amount is already in the lines that define the names and adding every line would count it
 *   twice;
 * - a line reads other lines (`sum`, `total`, `total above`, `prev`, `ans`, `line 2`), so the
 *   note says its own sum or builds on its lines, and adding every line would count them twice;
 * - an answered line is not an amount with a unit (a plain number, a percentage, a date, a
 *   check), is an error, or is still waiting on live data;
 * - fewer than two lines are answered, or the sum is too large to write.
 *
 * A line Solve gives no answer is prose to the reader, as on the card, and is left out.
 *
 * ```mermaid
 * flowchart LR
 *   LINES["The note's answered lines"] --> HONEST{"Amounts with units, none built on another?"}
 *   HONEST -->|"no"| NONE["No Total"]
 *   HONEST -->|"yes"| SUM["Solve Engine adds them"]
 *   SUM -->|"they cannot be added"| NONE
 *   SUM --> TOTAL["The Total, in the first line's unit"]
 * ```
 */
import { type ExpressionEngine, type Value, ValueType } from "solve-engine";
import type { RatesState } from "./exchangeRates.ts";
import { type ParsedNoteLine, shownText } from "./evaluate.ts";
import { definedName } from "./noteLanguage.ts";

/**
 * The label of a line that says a note's own Total.
 */
const TOTAL_LABEL = /^\s*total\s*:/i;

/**
 * How many amounts one sum adds; more are added in rounds of this many, so a note of thousands
 * of lines never makes one long expression.
 */
export const AMOUNTS_PER_SUM = 50;

/**
 * The amounts a note's Total adds, in order: every answered line, when each is an amount with a
 * unit; null when the note says its own Total, a line is not an amount, or one failed.
 */
export function totalAmounts(parsed: readonly ParsedNoteLine[]): Value[] | null {
  const amounts: Value[] = [];
  for (const line of parsed) {
    if (TOTAL_LABEL.test(line.text)) return null;
    const result = line.result;
    // A line with no answer reads as prose on the card, and adds nothing.
    if (result === null) continue;
    if (result.isError() || result.isPending() || result.type !== ValueType.Uom) return null;
    if (result.unit === undefined || result.unit === "") return null;
    amounts.push(result);
  }
  return amounts;
}

/**
 * The start of a line that may define a name: a word, more words or digits after it (Solve
 * reads `flight cost = 3 km` as the name `flight cost`), then `=`, `+=`, `-=` or a bracket. Only
 * such lines are read with the engine's lexer, which says whether they do.
 */
const MAY_DEFINE = /^\s*[\p{L}_][\p{L}\p{N}_\s]*(?:\(|[+-]?=)/u;

/**
 * The token types after a name that add to it or take from it (`x += 1 km`), which uses the name
 * the line sets.
 */
const ADDS_TO: ReadonlySet<unknown> = new Set(["PLUS_EQUALS", "MINUS_EQUALS"]);

/**
 * A word as Solve spells a name: letters, digits and underscores, not starting with a digit.
 */
const WORDS = /[\p{L}_][\p{L}\p{N}_]*/gu;

/**
 * A name a line defines, as its words, and whether the line adds to or takes from it.
 */
interface Definition {
  readonly words: readonly string[];
  readonly addsTo: boolean;
}

/**
 * The name `line` defines, read with the engine's lexer; null when it defines none.
 */
function definitionOf(engine: ExpressionEngine, line: string): Definition | null {
  if (!MAY_DEFINE.test(line)) return null;
  const tokens = engine.tokenizeForClassification(line);
  const name = definedName(tokens);
  if (name === null) return null;
  return { words: name.match(WORDS) ?? [], addsTo: ADDS_TO.has(tokens[1]?.type) };
}

/**
 * Whether `words` hold one of `names` as words in a row, each name kept under its first word.
 */
function holdsName(words: readonly string[], names: NamesByFirstWord): boolean {
  return words.some((word, start) =>
    (names.get(word) ?? []).some((name) =>
      name.every((part, offset) => words[start + offset] === part)
    )
  );
}

/**
 * The names a note defines, each once, kept under its first word.
 */
type NamesByFirstWord = ReadonlyMap<string, readonly (readonly string[])[]>;

/**
 * The names of `defined`, each once however many lines define it, kept under its first word.
 */
function namesByFirstWord(defined: readonly (Definition | null)[]): NamesByFirstWord {
  const names = new Map<string, (readonly string[])[]>();
  const seen = new Set<string>();
  for (const definition of defined) {
    const [first] = definition?.words ?? [];
    if (definition === null || first === undefined) continue;
    const key = definition.words.join(" ");
    if (seen.has(key)) continue;
    seen.add(key);
    const same = names.get(first);
    if (same === undefined) names.set(first, [definition.words]);
    else same.push(definition.words);
  }
  return names;
}

/**
 * Whether a line of `lines` uses a name a line defines, the names read with the engine's lexer.
 * A name of several words (`flight cost`) is used where its words stand in a row. A line's own
 * name on its left is not a use of it, unless the line adds to or takes from it (`x += 1 km`).
 * Any words that spell a name count as a use, even in a comment, so a doubt leaves the note
 * without a Total rather than with a wrong one.
 */
export function buildsOnNames(engine: ExpressionEngine, lines: readonly string[]): boolean {
  const defined = lines.map((line) => definitionOf(engine, line));
  const names = namesByFirstWord(defined);
  if (names.size === 0) return false;
  return lines.some((line, index) => {
    const definition = defined[index] ?? null;
    if (definition?.addsTo === true) return true;
    const words = line.match(WORDS) ?? [];
    return holdsName(words.slice(definition?.words.length ?? 0), names);
  });
}

/**
 * The token types of Solve's words that read other lines of the note: the lone `sum` or
 * `total` under a block (#447), `total above` and the other aggregates of the lines above,
 * `prev`, `line 2`, a call over lines and a section's sum, and `inputs of`.
 */
const READS_LINES: ReadonlySet<unknown> = new Set([
  "COLUMN_TOTAL",
  "TOTAL_ABOVE",
  "SUM_ABOVE",
  "AVERAGE_ABOVE",
  "COUNT_ABOVE",
  "MIN_ABOVE",
  "MAX_ABOVE",
  "MEDIAN_ABOVE",
  "PREV",
  "LINE_REF",
  "SUM_RANGE_CALL",
  "AVERAGE_RANGE_CALL",
  "SECTION_SUM",
  "SECTION_AVERAGE",
  "SECTION_COUNT",
  "INPUTS_OF",
]);

/**
 * The word Solve reads as the answer of the line above (`ans + 1 km`, `2ans`). The lexer gives it
 * no token type of its own, so it is found by its text on a plain word.
 */
const PREVIOUS_ANSWER = "ans";

/**
 * A line that may read other lines: one holding a word every such phrase of Solve's is spelled
 * with. Only such lines are read with the engine's lexer, which says whether they do.
 */
const MAY_READ_LINES = /prev|line|sum|total|above|section|inputs|ans/i;

/**
 * Whether `line` reads other lines of its note (`sum`, `total above`, `prev + 1 km`, `line 1 * 2`,
 * `ans * 2`), read with the engine's lexer.
 */
export function readsOtherLines(engine: ExpressionEngine, line: string): boolean {
  if (!MAY_READ_LINES.test(line)) return false;
  return engine.tokenizeForClassification(line).some((token) =>
    READS_LINES.has(token.type) || (token.type === "IDENT" && token.text === PREVIOUS_ANSWER)
  );
}

/**
 * An amount as Solve reads it back: its number, written in full, and its unit.
 */
function amountText(amount: Value): string | null {
  const number = amount.toNumber();
  return Number.isFinite(number) ? `(${String(number)} ${amount.unit ?? ""})` : null;
}

/**
 * The sum of `amounts`, added by `engine` in rounds of AMOUNTS_PER_SUM, in the first amount's
 * unit; null when they cannot be added.
 */
export function addAmounts(engine: ExpressionEngine, amounts: readonly Value[]): Value | null {
  let round: readonly Value[] = amounts;
  while (round.length > 1) {
    const next: Value[] = [];
    for (let start = 0; start < round.length; start += AMOUNTS_PER_SUM) {
      const terms = round.slice(start, start + AMOUNTS_PER_SUM).map(amountText);
      if (terms.some((term) => term === null)) return null;
      const sum = engine.evaluateExpression(terms.join(" + "));
      if (sum.isError() || sum.isPending() || sum.type !== ValueType.Uom) return null;
      next.push(sum);
    }
    round = next;
  }
  return round[0] ?? null;
}

/**
 * The Total of a note Solve read as `parsed`, as its card shows it, worked out with the rates in
 * `state` as of `now`; null when the note has none.
 */
export function noteTotal(
  engine: ExpressionEngine,
  parsed: readonly ParsedNoteLine[],
  state: RatesState,
  now: number,
): string | null {
  const amounts = totalAmounts(parsed);
  if (amounts === null || amounts.length < 2) return null;
  const answered = parsed.filter((line) => line.result !== null).map((line) => line.text);
  if (answered.some((line) => readsOtherLines(engine, line))) return null;
  if (buildsOnNames(engine, answered)) return null;
  const sum = addAmounts(engine, amounts);
  return sum === null || !Number.isFinite(sum.toNumber()) ? null : shownText(sum, state, now);
}

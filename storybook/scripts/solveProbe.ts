/**
 * @module
 * The Solve half of the keystroke probe (#1502): the note the probe types into and the readings
 * that say Solve worked it out while the keys were typed. The harness's stand-in for the core
 * (storybook/harness/solveStandIn.ts) runs the real Solve Engine in a worker on the 10,000 block
 * board, so each key's note reaches the engine and each answer comes back to the scene, the
 * editor's coloring, the card and the Total strip, as in the app. The note has 400 lines, the
 * most rows a note's card draws and the size `solve.note` is budgeted at (ADR-0158), and its
 * first line is a name the other lines build on, so a digit typed into it changes the answer of
 * about a hundred lines at once. A reading counts only if at least one answer came back and none
 * failed, so typing that never reached Solve can never pass (`answered`).
 */
import { delay } from "../../packages/common/module.ts";
import { NotFoundError } from "../../packages/validation/errors.ts";
import { EDITOR_FOCUSED } from "./keystrokeProbe.ts";
import type { PlaywrightPage } from "./storybookPackages.ts";

/**
 * The id of the note the probe adds.
 */
export const PROBE_NOTE = "probe-note";

/**
 * How many lines the probe's note has: the most rows a note's card draws.
 */
export const PROBE_NOTE_LINES = 400;

/**
 * The note's first line, a name the lines under it use. A digit typed after `budget = ` changes
 * what the name is worth.
 */
export const PROBE_NOTE_FIRST_LINE = "budget = 1 GBP";

/**
 * How far from the start of the first line the caret is put: after `budget = `.
 */
export const PROBE_CARET_COLUMN = "budget = ".length;

/**
 * The keys typed into the note: digits, so the line stays a sum Solve can work out.
 */
export const PROBE_DIGITS = "1234567890";

/**
 * The note's text as people write them: a first line that defines `budget`, then in each group
 * of four a name defined, a sum, a sum that uses `budget`, and a line of prose.
 */
export function probeNoteText(lines: number = PROBE_NOTE_LINES): string {
  // A count that is no whole number of lines (negative, fractional, not a number) is read as the
  // whole lines it holds, none for a negative one.
  const count = Number.isFinite(lines) ? Math.max(0, Math.floor(lines)) : 0;
  const text: string[] = [];
  for (let line = 0; line < count; line++) {
    if (line === 0) {
      text.push(PROBE_NOTE_FIRST_LINE);
      continue;
    }
    const defined = line - (line % 4);
    if (line % 4 === 0) text.push(`item${defined} = ${line + 1} * 2 GBP`);
    else if (line % 4 === 1) text.push(`item${defined} + ${line} GBP`);
    else if (line % 4 === 2) text.push(`item${defined} + budget`);
    else text.push(`Book item ${defined} before Friday`);
  }
  return text.join("\n");
}

/**
 * The probe's note as `board.block.add` takes it, at `x` and the board's top.
 */
export function probeNoteInput(x: number): {
  readonly block: {
    readonly id: string;
    readonly kind: "note";
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly text: string;
  };
} {
  return {
    block: {
      id: PROBE_NOTE,
      kind: "note",
      x: Number.isFinite(x) ? Math.round(x) : 0,
      y: 0,
      w: 480,
      h: 320,
      text: probeNoteText(),
    },
  };
}

/**
 * A script for the page that has an agent add the probe's note 400 board units to the right of
 * every block. True once the board took it.
 */
export function noteAddScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    if (harness === undefined) return false;
    let right = 0;
    for (const block of harness.blocks()) right = Math.max(right, block.x + block.w);
    const input = ${JSON.stringify(probeNoteInput(0))};
    const block = { ...input.block, x: Math.round(right + 400) };
    return harness.remote([{ command: "board.block.add", input: { block } }], "Agent");
  })()`;
}

/**
 * A script for the page that selects the probe's note alone. True once it is selected.
 */
export function noteSelectScript(): string {
  return `(() => {
    const harness = globalThis.notoriousStoryHarness;
    const block = harness?.block(${JSON.stringify(PROBE_NOTE)});
    if (block === undefined) return false;
    harness.select([block.id]);
    return true;
  })()`;
}

/**
 * A script for the page that answers the start of the probe's note as the board holds it now, or
 * null: the first line, which the digits are typed into.
 */
export function noteFirstLineScript(): string {
  return `(() => {
    const block = globalThis.notoriousStoryHarness?.block(${JSON.stringify(PROBE_NOTE)});
    return block === undefined ? null : block.text.split("\\n")[0] ?? "";
  })()`;
}

/**
 * True once the stand-in has handed the scene at least one answer from Solve.
 */
export const SOLVE_ANSWERED = `(globalThis.notoriousStoryHarness?.solved().answers ?? 0) > 0`;

/**
 * What the stand-in has done, read once every note it was sent is answered, dropped or reported.
 */
export const SOLVE_COUNTS = `(async () => {
  const harness = globalThis.notoriousStoryHarness;
  if (harness === undefined) return null;
  await harness.solvedSettled();
  return harness.solved();
})()`;

/**
 * What the stand-in did while keys were typed: notes sent, answers that reached the page, texts a
 * newer one overtook and work-outs that failed.
 */
export interface SolveReading {
  readonly sent: number;
  readonly answers: number;
  readonly overtaken: number;
  readonly failures: number;
}

/**
 * Whether a value is a count: a whole number that is not negative.
 */
function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * The stand-in's counts as the page answered them, or undefined when the answer is not four
 * counts.
 */
export function readCounts(value: unknown): SolveReading | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const sent: unknown = Reflect.get(value, "sent");
  const answers: unknown = Reflect.get(value, "answers");
  const overtaken: unknown = Reflect.get(value, "overtaken");
  const failures: unknown = Reflect.get(value, "failures");
  if (!isCount(sent) || !isCount(answers) || !isCount(overtaken) || !isCount(failures)) {
    return undefined;
  }
  return { sent, answers, overtaken, failures };
}

/**
 * What happened between two readings of the counts, or undefined when either is missing or the
 * later one is lower than the earlier (a page that started again).
 */
export function solveDuring(
  before: SolveReading | undefined,
  after: SolveReading | undefined,
): SolveReading | undefined {
  if (before === undefined || after === undefined) return undefined;
  const sent = after.sent - before.sent;
  const answers = after.answers - before.answers;
  const overtaken = after.overtaken - before.overtaken;
  const failures = after.failures - before.failures;
  if (sent < 0 || answers < 0 || overtaken < 0 || failures < 0) return undefined;
  return { sent, answers, overtaken, failures };
}

/**
 * Whether typing reached Solve: at least one answer came back to the page and no work-out failed.
 * A missing reading never counts.
 */
export function answered(reading: SolveReading | undefined): boolean {
  return reading !== undefined && reading.answers > 0 && reading.failures === 0;
}

/**
 * Answers a page script's value, failing with `what` when it is null or false.
 */
async function needed<Value>(page: PlaywrightPage, script: string, what: string): Promise<Value> {
  const value = await page.evaluate<Value | null>(script);
  if (value === null || value === false) {
    throw new NotFoundError({ message: `the Solve probe found no ${what}` });
  }
  return value;
}

/**
 * Reads the stand-in's counts once its work is settled; undefined when the story has none.
 */
export async function solveCounts(page: PlaywrightPage): Promise<SolveReading | undefined> {
  return readCounts(await page.evaluate<unknown>(SOLVE_COUNTS));
}

/**
 * Adds the probe's note, waits for Solve's first answer for it, selects it and opens its text
 * with Enter, then puts the caret in the first line after `budget = `. Answers the note's id.
 */
export async function openProbeNote(
  page: PlaywrightPage,
  showAt100: (id: string) => Promise<void>,
): Promise<string> {
  await needed<boolean>(page, noteAddScript(), "note added");
  // The first work-out is on a cold engine: the answer arrives within a second or two.
  await page.waitForFunction(SOLVE_ANSWERED, undefined, { timeout: 60_000, polling: 100 });
  await showAt100(PROBE_NOTE);
  await delay(600);
  await needed<boolean>(page, noteSelectScript(), "note selected");
  await press(page, "Enter");
  await page.waitForFunction(EDITOR_FOCUSED, undefined, { timeout: 10_000, polling: "raf" });
  // Enter put the caret at the end of the text; the first line is the one typed into.
  await press(page, "Home", "Control");
  for (let column = 0; column < PROBE_CARET_COLUMN; column++) {
    await press(page, "ArrowRight");
  }
  return PROBE_NOTE;
}

/**
 * Presses a key, with a modifier held when one is named.
 */
async function press(page: PlaywrightPage, key: string, modifier?: string): Promise<void> {
  if (modifier !== undefined) await page.keyboard.down(modifier);
  await page.keyboard.down(key);
  await page.keyboard.up(key);
  if (modifier !== undefined) await page.keyboard.up(modifier);
}

/**
 * Whether the digits typed reached the first line of the note on the board: it still starts with
 * the name and ends with the unit, with more digits between them than it began with.
 */
export function typedIntoFirstLine(line: unknown): boolean {
  if (typeof line !== "string") return false;
  const match = /^budget = (\d+) GBP$/.exec(line);
  return match !== null && (match[1]?.length ?? 0) > 1;
}

/**
 * @module
 * The table of step sentences (#4159). A step is defined once, as the sentence a person would
 * say with placeholders in it, and found by the text of a step in a feature file. A step no
 * sentence matches, or that two match, is refused: a scenario never runs around a step.
 *
 * The table is a value, not a module of its own state, so the runner's tests make their own.
 */
import type { StepBlock, TakenBy } from "./claims.ts";
import { ScenarioError, type ScenarioStep } from "./gherkin.ts";

/**
 * What a placeholder gives the step: `{string}` and `{word}` a text, `{int}` a whole number, whose
 * thousands may be set apart with commas.
 */
export type StepArgument = string | number;

/**
 * What a step does, in the world `W` of its scenario, with what its placeholders matched.
 */
export type StepRun<W> = (
  world: W,
  args: readonly StepArgument[],
  step: ScenarioStep,
) => Promise<void>;

/**
 * A step found for a text: what to run and what its placeholders matched.
 */
export interface FoundStep<W> {
  readonly run: StepRun<W>;
  readonly args: readonly StepArgument[];
}

/**
 * The longest sentence and the longest step text read, in characters.
 */
export const MAX_STEP_CHARS = 1024;

/**
 * Each placeholder, what it matches and whether it gives a number. `{word}` cannot hold a quote,
 * so it never takes a `{string}` for itself.
 */
const PLACEHOLDERS: ReadonlyMap<string, { readonly match: string; readonly whole: boolean }> =
  new Map([
    ["{string}", { match: '"([^"]*)"', whole: false }],
    ["{int}", { match: "(-?(?:\\d{1,3}(?:,\\d{3}){1,4}|\\d{1,15}))", whole: true }],
    ["{word}", { match: '([^\\s"]+)', whole: false }],
  ]);

const PLACEHOLDER = /\{string\}|\{int\}|\{word\}/g;

/**
 * One defined sentence, compiled.
 */
interface Defined<W> {
  readonly pattern: string;
  readonly match: RegExp;
  readonly whole: readonly boolean[];
  readonly run: StepRun<W>;
  readonly takes: StepBlock | null;
}

/**
 * `text` with every character that means something to a regular expression made literal.
 */
function literal(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The first word of `text`, which is how sentences near an undefined step are found.
 */
function firstWord(text: string): string {
  return text.trim().split(/\s+/, 1)[0] ?? "";
}

/**
 * The step sentences of one run.
 */
export class StepTable<W> {
  readonly #defined: Defined<W>[] = [];

  /**
   * Defines the sentence `pattern`. `{string}` matches a double quoted text and gives it without
   * the quotes, `{int}` a whole number, `{word}` one word; every other character is itself, and
   * the whole step text must match. `takes` says the step reads a table or a quoted text under it:
   * a feature file that gives a step one it does not take, or leaves out one it does, is refused.
   * Throws `scenario.step.duplicate` for a sentence defined twice and `scenario.invalid` for an
   * empty or too long one.
   */
  defineStep(pattern: string, run: StepRun<W>, takes: StepBlock | null = null): void {
    if (pattern.trim() === "" || pattern.length > MAX_STEP_CHARS) {
      throw new ScenarioError(
        "scenario.invalid",
        `A step sentence has 1 to ${MAX_STEP_CHARS} characters`,
      );
    }
    if (this.#defined.some((defined) => defined.pattern === pattern)) {
      throw new ScenarioError("scenario.step.duplicate", `"${pattern}" is defined twice`);
    }
    const whole: boolean[] = [];
    let source = "";
    let from = 0;
    for (const found of pattern.matchAll(PLACEHOLDER)) {
      const placeholder = PLACEHOLDERS.get(found[0]);
      if (placeholder === undefined) continue;
      source += literal(pattern.slice(from, found.index)) + placeholder.match;
      whole.push(placeholder.whole);
      from = found.index + found[0].length;
    }
    source += literal(pattern.slice(from));
    this.#defined.push({ pattern, match: new RegExp(`^${source}$`, "u"), whole, run, takes });
  }

  /**
   * The one step whose sentence matches `text`. Throws `scenario.step.undefined` when none does,
   * naming the sentences that start with the same word, and `scenario.step.ambiguous` when more
   * than one does, naming them.
   */
  findStep(text: string): FoundStep<W> {
    const shown = text.length > MAX_STEP_CHARS ? `${text.slice(0, 80)}...` : text;
    const found = text.length > MAX_STEP_CHARS ? [] : this.#matches(text);
    const [first, second] = found;
    // Nothing matched: name the sentences that start the same, the likeliest slip.
    if (first === undefined) {
      const word = firstWord(text);
      const near = this.#defined
        .filter((defined) => firstWord(defined.pattern) === word)
        .map((defined) => `"${defined.pattern}"`);
      const hint = near.length === 0
        ? "No step sentence starts with the same word."
        : `Sentences that start the same: ${near.join(", ")}.`;
      throw new ScenarioError(
        "scenario.step.undefined",
        `No step is defined for "${shown}". ${hint}`,
      );
    }
    // Two sentences that both match would make the outcome depend on their order.
    if (second !== undefined) {
      const names = found.map((each) => `"${each.defined.pattern}"`).join(", ");
      throw new ScenarioError(
        "scenario.step.ambiguous",
        `"${shown}" matches more than one step: ${names}`,
      );
    }
    return { run: first.defined.run, args: first.args };
  }

  /**
   * What the step for `text` takes under it, or null when it takes nothing or `findStep` would
   * refuse the text.
   */
  readonly takenBy: TakenBy = (text) => {
    const [first, second] = text.length > MAX_STEP_CHARS ? [] : this.#matches(text);
    return second === undefined ? first?.defined.takes ?? null : null;
  };

  /**
   * Every defined sentence `text` matches, with what its placeholders took.
   */
  #matches(text: string): { readonly defined: Defined<W>; readonly args: StepArgument[] }[] {
    const found = [];
    for (const defined of this.#defined) {
      const groups = defined.match.exec(text);
      if (groups === null) continue;
      const args = defined.whole.map((whole, index) => {
        const taken = groups[index + 1] ?? "";
        return whole ? Number(taken.replaceAll(",", "")) : taken;
      });
      found.push({ defined, args });
    }
    return found;
  }
}

/**
 * The text at `index` of a step's arguments. A step that asks for a text where its sentence has
 * a number, or past its last placeholder, is written wrong and is said so.
 */
export function textAt(args: readonly StepArgument[], index: number): string {
  const value = args[index];
  if (typeof value !== "string") {
    throw new ScenarioError("scenario.invalid", `The step has no text at placeholder ${index}`);
  }
  return value;
}

/**
 * The whole number at `index` of a step's arguments, refused as `textAt` refuses a text.
 */
export function numberAt(args: readonly StepArgument[], index: number): number {
  const value = args[index];
  if (typeof value !== "number") {
    throw new ScenarioError("scenario.invalid", `The step has no number at placeholder ${index}`);
  }
  return value;
}

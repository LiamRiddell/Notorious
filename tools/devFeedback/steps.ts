/**
 * @module
 * The steps of an agent run as a thread shows them: one line for each tool the agent used, with a
 * state, how long it took and, for a file edit, the change. A step is written to the thread as an
 * event of kind `step` whose words are this JSON, once when it starts and once when it ends; a
 * reader keeps the last line of each step. The schema and the fold are shared by the loop that
 * writes steps and the overlay that draws them, so neither trusts the other.
 */
import { checkJson, number, object, oneOf, optional, text } from "@notorious/validation";
import { FEEDBACK_LIMITS, type FeedbackHistoryEntry } from "./schema.ts";

/**
 * The states a step is in: running, finished, failed, or ended because the run was stopped or
 * crashed with the step still open.
 */
export const STEP_STATES = ["running", "done", "failed", "stopped"] as const;

/**
 * One state of a step.
 */
export type StepState = (typeof STEP_STATES)[number];

/**
 * The most characters of an edit's change a step carries, so one line fits a thread event.
 */
export const DIFF_LIMIT = 900;

/**
 * The most characters of a tool's output a step carries (a file excerpt, command output, search
 * results), so the step and its output fit one thread event.
 */
export const OUTPUT_LIMIT = 700;

const stepSchema = object({
  id: text({ min: 1, max: 80, pattern: /^[A-Za-z0-9_-]+$/ }),
  tool: text({ min: 1, max: 40 }),
  label: text({ min: 1, max: 160 }),
  target: optional(text({ max: 160 })),
  state: oneOf(STEP_STATES),
  ms: optional(number({ min: 0, max: 86_400_000, whole: true })),
  diff: optional(text({ max: DIFF_LIMIT })),
  output: optional(text({ max: OUTPUT_LIMIT })),
  cut: optional(number({ min: 0, max: 1_000_000, whole: true })),
});

/**
 * One line of a step.
 */
export interface StepLine {
  readonly id: string;
  readonly tool: string;
  readonly label: string;
  /**
   * What the tool acted on: a path, a command, a search pattern.
   */
  readonly target?: string | undefined;
  readonly state: StepState;
  readonly ms?: number | undefined;
  readonly diff?: string | undefined;
  /**
   * The tool's response as text, cut to `OUTPUT_LIMIT`, with secret-looking values hidden.
   */
  readonly output?: string | undefined;
  /**
   * How many characters of the response were cut, when it was cut.
   */
  readonly cut?: number | undefined;
}

/**
 * A step as the words of a thread event.
 */
export function encodeStep(step: StepLine): string {
  // A cut can split a character in two and the reader refuses a broken one, so every text is made
  // whole first; the count of cut characters is kept inside what the reader accepts.
  const whole = (value: string | undefined) => value?.toWellFormed();
  let output = whole(step.output);
  let diff = whole(step.diff);
  const base = {
    ...step,
    label: step.label.toWellFormed(),
    target: whole(step.target),
    cut: step.cut === undefined ? undefined : Math.min(step.cut, 1_000_000),
  };
  let encoded = JSON.stringify({ ...base, diff, output });
  // JSON escaping can make a line longer than its text; the thread refuses a line over the limit
  // of a note, so the response and the change are halved until the line fits, never dropped whole.
  while (encoded.length > FEEDBACK_LIMITS.note && (output !== undefined || diff !== undefined)) {
    if (output !== undefined) {
      output = output.length > 40 ? output.slice(0, output.length >> 1).toWellFormed() : undefined;
    } else if (diff !== undefined) {
      diff = diff.length > 40 ? diff.slice(0, diff.length >> 1).toWellFormed() : undefined;
    }
    encoded = JSON.stringify({ ...base, diff, output });
  }
  return encoded;
}

/**
 * The step in a thread event's words, or null when they are not a step (a hand-written or
 * damaged line is shown as nothing, never as a crash).
 */
export function readStep(words: string): StepLine | null {
  const read = checkJson(stepSchema, words, "step");
  if (!read.ok) return null;
  const value = read.value;
  return {
    id: value.id,
    tool: value.tool,
    label: value.label,
    state: value.state,
    ...(value.ms === undefined ? {} : { ms: value.ms }),
    ...(value.target === undefined ? {} : { target: value.target }),
    ...(value.diff === undefined ? {} : { diff: value.diff }),
    ...(value.output === undefined ? {} : { output: value.output }),
    ...(value.cut === undefined ? {} : { cut: value.cut }),
  };
}

/**
 * What a thread draws, in order: a plain entry, or a step with its latest state.
 */
export type ThreadPart =
  | { readonly type: "entry"; readonly entry: FeedbackHistoryEntry; readonly index: number }
  | {
    readonly type: "step";
    readonly step: StepLine;
    readonly at: string;
    readonly index: number;
  };

/**
 * Folds a thread's history into parts: each step appears once, where it began, with the state of
 * its last line, so a running step becomes a finished one in place.
 */
export function threadParts(history: readonly FeedbackHistoryEntry[]): ThreadPart[] {
  // A step's first line fixes its place; later lines of the same step replace it there.
  const parts: ThreadPart[] = [];
  const position = new Map<string, number>();
  for (const [index, entry] of history.entries()) {
    const step = entry.kind === "step" ? readStep(entry.text) : null;
    if (entry.kind === "step" && step === null) continue;
    if (step === null) {
      parts.push({ type: "entry", entry, index });
      continue;
    }
    const known = position.get(step.id);
    if (known === undefined) {
      position.set(step.id, parts.length);
      parts.push({ type: "step", step, at: entry.at, index });
    } else {
      const first = parts[known];
      // A later line carries the result; what the first line held (the change, the target) stays.
      const earlier = first?.type === "step" ? first.step : undefined;
      parts[known] = {
        type: "step",
        step: {
          ...earlier,
          ...step,
          diff: step.diff ?? earlier?.diff,
          target: step.target ?? earlier?.target,
        },
        at: first?.type === "step" ? first.at : entry.at,
        index: first?.index ?? index,
      };
    }
  }
  return parts;
}

/**
 * Words for a duration: milliseconds under a second, else seconds with one decimal.
 */
export function elapsedWords(ms: number): string {
  return ms < 1_000 ? `${Math.max(0, Math.round(ms))} ms` : `${(ms / 1_000).toFixed(1)} s`;
}

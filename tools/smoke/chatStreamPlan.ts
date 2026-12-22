/**
 * @module
 * The plan of the chat stream run on the built app (#3178, docs/mvp.md section 6, ADR-0536,
 * ADR-0538): what the stand-in model says, what the run reads while the reply streams, and how
 * the two readings are held to `canvas.keystroke` and `canvas.pan-zoom.fps` in
 * `benchmarks/budgets.json`. Pure, so tests hold the plan without an app.
 *
 * The run sets up a provider of the kind `local` at the stand-in's address, sends one turn from
 * the chat's composer, and, while the stand-in is still sending the reply a word at a time, reads
 * the time of each keystroke into a note (from the key to the end of the next frame) and the frame
 * rate of a pan of the board of 10,000 stickies. A reading counts only when the reply was still
 * streaming when it ended, so a reply that finished early reads as a problem and never as a pass.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Run as Chat stream run
 *   participant App as Packaged app
 *   participant Worker as Stream worker (fenced)
 *   participant Model as Stand-in model
 *   Run->>App: provider, model, 10,000 stickies, a note
 *   Run->>App: type the question, Enter
 *   App->>Worker: turn.start
 *   Worker->>Model: POST /v1/chat/completions (stream)
 *   Model-->>Worker: one word every 200 ms
 *   Run->>App: keys into the note, then a pan, while words arrive
 *   Model-->>Worker: the last word, done
 *   Run->>App: the whole reply shows, readings held to the budgets
 * ```
 */
import { missedBudgets } from "../../benchmarks/budgetCheck.ts";
import { frameStatistics, percentile } from "../../storybook/scripts/frameStatistics.ts";

/**
 * The model the stand-in lists and answers as.
 */
export const STAND_IN_MODEL = "smoke-stand-in";

/**
 * What the person types into the chat.
 */
export const QUESTION = "Say a few words so the smoke run can read the stream.";

/**
 * The words the reply is made of, cycled to `REPLY_PIECES` pieces.
 */
const WORDS: readonly string[] = [
  "Streaming",
  "words",
  "arrive",
  "one",
  "at",
  "a",
  "time",
  "while",
  "the",
  "board",
  "stays",
  "quick",
];

/**
 * How many pieces the reply is sent in, and how long the stand-in waits between two: sixteen
 * seconds in all, longer than the two readings together take.
 */
export const REPLY_PIECES = 80;

/**
 * The wait between two pieces, in milliseconds.
 */
export const PIECE_DELAY_MS = 200;

/**
 * The pieces the stand-in sends: the first a word, each next a space and a word.
 */
export function replyPieces(): string[] {
  return Array.from({ length: REPLY_PIECES }, (_, index) => {
    const word = WORDS[index % WORDS.length] ?? "";
    return index === 0 ? word : ` ${word}`;
  });
}

/**
 * The whole reply the stand-in sends.
 */
export function replyText(): string {
  return replyPieces().join("");
}

/**
 * The first words of the reply: once the page shows them, the stream has reached the person.
 */
export const FIRST_WORDS = "Streaming words arrive";

/**
 * The letters typed into the note for the keystroke reading, one key every `KEY_GAP_MS`.
 */
export const TYPED_KEYS = "streamingreply";

/**
 * The wait between two keys, in milliseconds: a fast typist.
 */
export const KEY_GAP_MS = 60;

/**
 * How long the pan lasts, in milliseconds.
 */
export const PAN_MS = 3_000;

/**
 * The fewest keys and frames a reading is held to.
 */
export const MIN_KEYS = 10;

/**
 * The fewest frames a pan reading is held to.
 */
export const MIN_FRAMES = 60;

/**
 * The budgets the two readings are held to.
 */
export const KEYSTROKE_BUDGET = "canvas.keystroke";

/**
 * The pan budget.
 */
export const PAN_BUDGET = "canvas.pan-zoom.fps";

/**
 * The control reading: the same keys and the same pan with no stream running, so a miss in the
 * streaming reading can be told from a miss the board has on its own. Information only; it never
 * fails the run.
 */
export interface ControlReading {
  /**
   * The key times, in milliseconds.
   */
  readonly keyMs: readonly number[];
  /**
   * The frame times of the pan.
   */
  readonly frames: readonly number[];
}

/**
 * What the run read from the page and the stand-in.
 */
export interface ChatStreamReading {
  /**
   * The same keys and pan read before the turn started, when no stream ran.
   */
  readonly control?: ControlReading;
  /**
   * The times from each key to the end of the frame that showed it, in milliseconds.
   */
  readonly keyMs: readonly number[];
  /**
   * The frame times of the pan, as `requestAnimationFrame` gave them.
   */
  readonly frames: readonly number[];
  /**
   * Whether the camera moved under the pan.
   */
  readonly panMoved: boolean;
  /**
   * Whether the stand-in was still sending when the keys ended, and when the pan ended.
   */
  readonly streamingAfterKeys: boolean;
  readonly streamingAfterPan: boolean;
  /**
   * Whether the page showed the first words while the stream ran, and the whole reply after.
   */
  readonly wordsWhileStreaming: boolean;
  readonly wholeReply: boolean;
  /**
   * Whether the chat showed the newest words again after the keys and after the pan, so it kept
   * drawing the reply under load.
   */
  readonly renderedAfterKeys: boolean;
  readonly renderedAfterPan: boolean;
  /**
   * How many turns the stand-in was asked for (one expected), and whether it was asked to stream.
   */
  readonly turns: number;
  readonly asked: boolean;
}

/**
 * What the run reports of the two readings.
 */
export interface ChatStreamSummary {
  readonly keystrokes: number;
  readonly keystrokeP95Ms: number;
  readonly keystrokeLongestMs: number;
  readonly frames: number;
  readonly lowestFps: number;
  readonly meanFps: number;
  readonly refreshHz: number;
  readonly longestFrameMs: number;
}

/**
 * The summary of a reading: the keys' 95th percentile and longest, and the pan's lowest and mean
 * frame rate, with the display's refresh as the median frame interval implies. NaN where nothing
 * was measured.
 */
export function summarize(reading: ControlReading): ChatStreamSummary {
  const keys = reading.keyMs.filter((time) => Number.isFinite(time) && time >= 0 && time <= 10_000)
    .toSorted((left, right) => left - right);
  const frames = frameStatistics(reading.frames);
  const intervals = reading.frames.slice(1).map((time, index) =>
    time - (reading.frames[index] ?? 0)
  )
    .filter((gap) => gap > 0).toSorted((left, right) => left - right);
  const median = percentile(intervals, 0.5);
  const tenth = (value: number) => Math.round(value * 10) / 10;
  return {
    keystrokes: keys.length,
    keystrokeP95Ms: keys.length === 0 ? Number.NaN : tenth(percentile(keys, 0.95)),
    keystrokeLongestMs: keys.length === 0 ? Number.NaN : tenth(keys.at(-1) ?? Number.NaN),
    frames: frames?.frames ?? 0,
    lowestFps: frames?.lowestFps ?? Number.NaN,
    meanFps: frames?.meanFps ?? Number.NaN,
    refreshHz: median > 0 ? tenth(1_000 / median) : Number.NaN,
    longestFrameMs: frames?.longestFrameMs ?? Number.NaN,
  };
}

/**
 * What the report keeps of a reading: the summary and the facts about the stream, never the raw
 * key and frame times.
 */
export function reportOf(reading: ChatStreamReading): Record<string, unknown> {
  return {
    ...summarize(reading),
    control: reading.control === undefined ? null : summarize(reading.control),
    panMoved: reading.panMoved,
    streamingAfterKeys: reading.streamingAfterKeys,
    streamingAfterPan: reading.streamingAfterPan,
    wordsWhileStreaming: reading.wordsWhileStreaming,
    wholeReply: reading.wholeReply,
    renderedAfterKeys: reading.renderedAfterKeys,
    renderedAfterPan: reading.renderedAfterPan,
    turns: reading.turns,
    asked: reading.asked,
  };
}

/**
 * What is wrong with a reading against the budgets file, or nothing: the turn did not go through
 * the stand-in, the words did not arrive while it streamed, a reading ended after the stream did,
 * the pan moved nothing or too few keys and frames were read, or a budget was missed.
 */
export function chatStreamProblems(budgets: unknown, reading: ChatStreamReading): string[] {
  const summary = summarize(reading);
  // The facts about the stream come first, then the two budgets; any one of them fails the run.
  const problems: string[] = [];
  if (reading.turns !== 1 || !reading.asked) {
    problems.push(
      `the stand-in model was asked for ${reading.turns} streamed turns, not one: ` +
        "the turn did not go through the stream worker",
    );
  }
  if (!reading.wordsWhileStreaming) problems.push("the first words never showed while it streamed");
  if (!reading.wholeReply) problems.push("the whole reply never showed in the chat");
  if (!reading.renderedAfterKeys) {
    problems.push("the chat stopped drawing the reply during the keys");
  }
  if (!reading.renderedAfterPan) problems.push("the chat stopped drawing the reply during the pan");
  if (!reading.streamingAfterKeys) problems.push("the reply ended before the keys were read");
  if (!reading.streamingAfterPan) problems.push("the reply ended before the pan was read");
  if (!reading.panMoved) problems.push("the pan did not move the camera");
  if (summary.keystrokes < MIN_KEYS) {
    problems.push(`${summary.keystrokes} keys were read, fewer than ${MIN_KEYS}`);
  }
  if (summary.frames < MIN_FRAMES) {
    problems.push(`${summary.frames} frames were read, fewer than ${MIN_FRAMES}`);
  }
  return [
    ...problems,
    ...missedBudgets(budgets, [
      {
        id: KEYSTROKE_BUDGET,
        // The budget is a limit on the slowest key, as the Storybook probe reads it.
        value: summary.keystrokeLongestMs,
        unmeasured: `${KEYSTROKE_BUDGET}: no key was measured`,
      },
      {
        id: PAN_BUDGET,
        value: summary.lowestFps,
        unmeasured: `${PAN_BUDGET}: no frame was measured`,
      },
    ]),
  ];
}

/**
 * @module
 * What the core needs to run a chat turn (agent chat step 6, ADR-0536): a model's turn streams, so
 * it is not one question and one answer as `ModelSource.complete` is. The core starts a turn with
 * the history, the tools and the model's address, hears what the model does as reports (its words,
 * a call it asks for, the end), answers each call, and may stop the turn. The turn itself runs in
 * the stream worker (`@notorious/ai-providers`), a thread of the shell host fenced to the one host
 * and port of the model, because the core worker may not reach the network.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Core as Core worker
 *   participant Host as Shell host
 *   participant Worker as Stream worker (fenced)
 *   Core->>Host: turn.start (history, tools, key)
 *   Host->>Worker: stream.start
 *   Worker-->>Host: stream.event (text, steps)
 *   Host-->>Core: turn.report event
 *   Worker->>Host: tool.call
 *   Host-->>Core: turn.report tool
 *   Core->>Host: turn.tool (the gateway's answer)
 *   Host->>Worker: tool.result
 *   Worker-->>Host: stream.ended
 *   Host-->>Core: turn.report ended
 * ```
 *
 * Everything the host sends back is read again here as input from another thread: text is cut to a
 * limit, a code must be one of ours, and a report that does not read ends the turn as failed.
 */
import {
  check,
  type InferReadonly,
  list,
  literal,
  nullable,
  number,
  object,
  oneOf,
  optional,
  text,
  unknownValue,
  variant,
} from "@notorious/validation";
import { STREAM_MESSAGE, STREAM_TOOL } from "@notorious/ai-providers/host";
import { isHiddenCharacter } from "@notorious/protocol";

/**
 * The request shapes the stream worker speaks.
 */
export const TURN_SHAPES = ["openai-compatible", "anthropic"] as const;

/**
 * The fields of one turn: where the model is, who it is, the history and the tools it may call.
 */
export const TURN_CALL_FIELDS = {
  shape: oneOf(TURN_SHAPES),
  endpoint: text({ min: 1, max: 2_048 }),
  model: text({ min: 1, max: 200 }),
  key: nullable(text({ min: 1, max: 4_096 })),
  messages: list(STREAM_MESSAGE, { max: 100 }),
  tools: list(STREAM_TOOL, { max: 16 }),
};

/**
 * A turn's call, as one schema.
 */
export const TURN_CALL = object(TURN_CALL_FIELDS);

/**
 * A turn as the core starts it.
 */
export type TurnCall = InferReadonly<typeof TURN_CALL>;

/**
 * The longest word of the model one report holds, in characters.
 */
export const MAX_REPORT_TEXT = 20_000;

/**
 * How a turn ended: it answered, the person stopped it, it used up its steps, or it failed.
 */
export const TURN_ENDS = ["answered", "stopped", "step-limit", "failed"] as const;

/**
 * How one step the model took came out.
 */
const STEP_OUTCOMES = ["done", "refused", "failed"] as const;

/**
 * What the model did during a turn, as one report.
 */
export const TURN_REPORT = variant("kind", [
  object({
    kind: literal("event"),
    event: variant("type", [
      object({ type: literal("text"), text: text({ max: MAX_REPORT_TEXT }) }),
      object({ type: literal("waiting") }),
      object({
        type: literal("notice"),
        notice: oneOf(["no-tools", "no-streaming-usage", "no-streaming"]),
      }),
      object({
        type: literal("step.start"),
        callId: text({ max: 128 }),
        name: text({ max: 64 }),
        count: number({ min: 0, max: 1_000, whole: true }),
      }),
      object({
        type: literal("step.end"),
        callId: text({ max: 128 }),
        outcome: oneOf(STEP_OUTCOMES),
        sentence: text({ max: 400 }),
      }),
    ]),
  }),
  object({
    kind: literal("tool"),
    callId: text({ min: 1, max: 128 }),
    name: text({ min: 1, max: 64 }),
    input: unknownValue(),
  }),
  object({
    kind: literal("ended"),
    outcome: oneOf(TURN_ENDS),
    code: nullable(text({ max: 64, pattern: /^[a-z][a-z0-9.-]{0,63}$/ })),
    // Set when the model's last reply was cut at its length limit or withheld by a filter.
    truncated: optional(oneOf(["length", "filtered"])),
  }),
]);

/**
 * One report of a turn.
 */
export type TurnReport = InferReadonly<typeof TURN_REPORT>;

/**
 * A piece of the model's words with the characters a person cannot see taken out (a zero width
 * mark, a right to left override, a control code) and line breaks kept as new lines. It is not
 * trimmed: a piece that begins or ends with a space is the space between two words.
 */
export function cleanChunk(text: string): string {
  let clean = "";
  for (const character of text) {
    if (character === "\n" || character === "\t" || character === " ") clean += character;
    else if (character !== "\r" && !isHiddenCharacter(character.codePointAt(0) ?? 0)) {
      clean += character;
    }
  }
  return clean;
}

/**
 * Reads what the host said of a turn; null for what does not read. The turn it belongs to is the
 * caller's: a report names no turn here.
 */
export function readTurnReport(value: unknown): TurnReport | null {
  const read = check(TURN_REPORT, value, "turn.report");
  if (!read.ok) return null;
  if (read.value.kind === "event" && read.value.event.type === "text") {
    return { ...read.value, event: { type: "text", text: cleanChunk(read.value.event.text) } };
  }
  return read.value;
}

/**
 * What a running turn takes from the core: the answer to a call it asked for, and Stop.
 */
export interface TurnHandle {
  /**
   * Answers a call the model asked for. A call the turn is not waiting for is ignored.
   */
  answer(callId: string, ok: boolean, text: string): void;
  /**
   * Stops the turn: the model's request is dropped and the turn ends as stopped.
   */
  stop(): void;
}

/**
 * Where the core's turns run: whether a model can be reached from here, and a turn started with the
 * function that hears its reports. The last report of every turn is `ended`, whatever went wrong
 * on the way: a host that fails, a worker that stops, a report that does not read.
 */
export interface TurnSource {
  readonly available: boolean;
  start(call: TurnCall, onReport: (report: TurnReport) => void): TurnHandle;
}

/**
 * The source of a core with no host to run a turn: never available, and a turn that ends at once
 * as failed with the code of a model that cannot be reached.
 */
export const NO_TURN_SOURCE: TurnSource = {
  available: false,
  start: (_call, onReport) => {
    queueMicrotask(() => onReport({ kind: "ended", outcome: "failed", code: "model.unreachable" }));
    return { answer: () => {}, stop: () => {} };
  },
};

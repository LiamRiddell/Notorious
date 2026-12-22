/**
 * @module
 * Run progress (agent chat step 8, ADR-0538, docs/features/agent-chat.md section 14.3): what the
 * built-in agent's run tells the page while it works, on the topic `run/<run id>`. The page chooses
 * the run id (a random string) and follows the topic before it sends `app.agent.run` with that id,
 * so nothing the run says is missed. The topic's events are versioned: each carries `version`, and a
 * page that does not know the version refuses the event by name and waits for the final answer
 * instead, which always holds the whole reply.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Page
 *   participant Core
 *   participant Worker as Stream worker
 *   Page->>Core: subscribe run/ID
 *   Core-->>Page: run.snapshot (version)
 *   Page->>Core: app.agent.run (run: ID)
 *   Worker-->>Core: words, step.start, step.end
 *   Core-->>Page: run.text (a batch of words, cleaned)
 *   Core-->>Page: run.step.start, run.step.end
 *   Worker-->>Core: ended
 *   Core-->>Page: run.end (closes every open step first)
 *   Core-->>Page: the answer, whole, which replaces the streamed text
 * ```
 *
 * Every event has `at`, a number that grows by one for each event of the run, so a page drops an
 * event it has already applied or one that arrives after a later one.
 */
import type { Schema } from "./schema.ts";
import { list, nullable, number, object, oneOf, text } from "./schema.ts";

/**
 * The version of the run progress protocol this build sends and reads.
 */
export const RUN_PROGRESS_VERSION = 1;

/**
 * What a run id looks like: the page's own random string, letters, digits, dashes and underscores.
 */
export const RUN_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

/**
 * The most characters of the model's words one `run.text` event holds. The core cuts longer words
 * into several events.
 */
export const MAX_RUN_TEXT = 16_000;

/**
 * The most steps one run tells the page about; further steps are done but not told.
 */
export const MAX_RUN_STEPS = 200;

/**
 * The most block ids one `run.step.touch` carries; the step's `total` says how many it touched.
 */
export const MAX_STEP_IDS = 1_000;

/**
 * How a step came out, as `run.step.end` says.
 */
export const RUN_STEP_OUTCOMES = ["done", "refused", "failed", "closed"] as const;

/**
 * How a run ended, as `run.end` says.
 */
export const RUN_END_OUTCOMES = ["answered", "stopped", "step-limit", "failed"] as const;

/**
 * The calm notes a run gives besides its words: the model is slow to start, or cannot do something.
 */
export const RUN_NOTES = ["waiting", "no-tools", "no-streaming-usage", "no-streaming"] as const;

/**
 * The run id as a schema.
 */
const RUN = text({ pattern: RUN_ID_PATTERN, max: 64 });

/**
 * The number of the event within the run, from 1.
 */
const AT = number({ min: 1, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * The protocol version as a schema; any whole number is read so that the page can name a version
 * it does not know.
 */
const VERSION = number({ min: 0, max: 1_000_000, whole: true });

/**
 * A step's id: the model's call id.
 */
const STEP = text({ min: 1, max: 128 });

/**
 * What every event of a run carries.
 */
const COMMON = {
  run: RUN,
  version: VERSION,
  at: number({ min: 0, max: Number.MAX_SAFE_INTEGER, whole: true }),
};

/**
 * The first event of the topic.
 */
export const RUN_SNAPSHOT = object({ ...COMMON });

/**
 * A batch of the model's words, with what a person cannot see taken out.
 */
export const RUN_TEXT = object({ ...COMMON, at: AT, text: text({ max: MAX_RUN_TEXT }) });

/**
 * A step began: the command's name and how many steps there are so far.
 */
export const RUN_STEP_START = object({
  ...COMMON,
  at: AT,
  step: STEP,
  name: text({ max: 64 }),
  count: number({ min: 0, max: 1_000, whole: true }),
});

/**
 * What a step is about, told once after it began (agent chat step 9, ADR-0540): the registered tool
 * the model asked for (the step itself is `call_tool`, the one function that runs a tool), the
 * tool's title for the words a person reads, the ids of the blocks it names (at most
 * `MAX_STEP_IDS`, in the order it named them) and how many that is in all, a name or a query cut
 * to 40 characters, and the kind of block it adds. Ids are read from the call's arguments only
 * when they look like ids; the page checks them against the board before it shows any of them.
 */
export const RUN_STEP_TOUCH = object({
  ...COMMON,
  at: AT,
  step: STEP,
  tool: text({ max: 64 }),
  title: text({ max: 80 }),
  ids: list(text({ min: 1, max: 64 }), { max: MAX_STEP_IDS }),
  total: number({ min: 0, max: 1_000_000, whole: true }),
  label: text({ max: 40 }),
  kind: text({ max: 24 }),
});

/**
 * A step ended, with its outcome and, for a refusal, the sentence saying why.
 */
export const RUN_STEP_END = object({
  ...COMMON,
  at: AT,
  step: STEP,
  outcome: oneOf(RUN_STEP_OUTCOMES),
  sentence: text({ max: 400 }),
});

/**
 * The states of an approval card, as `run.approval` tells them: waiting for the person, allowed
 * for this turn ("Allow once"), allowed for this chat, not allowed (the agent was told), and
 * expired (the run ended, was stopped or lost before the person answered, so nothing was changed).
 */
export const APPROVAL_STATUSES = [
  "waiting",
  "allowed",
  "allowedChat",
  "denied",
  "expired",
] as const;

/**
 * The most steps one approval card lists.
 */
export const MAX_APPROVAL_STEPS = 50;

/**
 * An approval request (agent chat step 10, ADR-0541): the card of one turn, whole each time it is
 * told. `steps` are the call ids of the calls held for the person, which the page words from the
 * steps it was told of; `status` is where the card is. The same `request` is told again while it
 * waits, with more steps, and once more when it is answered or expires. The request id is the
 * core's own; the steps are only call ids the run already told as steps, which are the model's own words
 * (1 to 128 characters), drawn as text and never read as anything else.
 */
export const RUN_APPROVAL = object({
  ...COMMON,
  at: AT,
  request: text({ min: 1, max: 64 }),
  status: oneOf(APPROVAL_STATUSES),
  steps: list(STEP, { max: MAX_APPROVAL_STEPS }),
});

/**
 * A calm note about the model.
 */
export const RUN_NOTE = object({ ...COMMON, at: AT, note: oneOf(RUN_NOTES) });

/**
 * The run ended; the topic closes after it.
 */
export const RUN_END = object({
  ...COMMON,
  at: AT,
  outcome: oneOf(RUN_END_OUTCOMES),
  code: nullable(text({ max: 64 })),
});

/**
 * The run topic's events as the Core API lists them: each name with the topic it belongs to and the
 * schema its data is read against.
 */
export const RUN_EVENT_KINDS: ReadonlyArray<
  readonly [string, { readonly topic: "run"; readonly data: Schema<unknown> }]
> = [
  ["run.snapshot", { topic: "run", data: RUN_SNAPSHOT }],
  ["run.text", { topic: "run", data: RUN_TEXT }],
  ["run.step.start", { topic: "run", data: RUN_STEP_START }],
  ["run.step.touch", { topic: "run", data: RUN_STEP_TOUCH }],
  ["run.step.end", { topic: "run", data: RUN_STEP_END }],
  ["run.approval", { topic: "run", data: RUN_APPROVAL }],
  ["run.note", { topic: "run", data: RUN_NOTE }],
  ["run.end", { topic: "run", data: RUN_END }],
];

/**
 * The names of the events the run topic sends after its snapshot.
 */
export const RUN_EVENT_NAMES = [
  "run.text",
  "run.step.start",
  "run.step.touch",
  "run.step.end",
  "run.approval",
  "run.note",
  "run.end",
] as const;

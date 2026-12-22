/**
 * @module
 * What the chat knows of a reply while it is still being written (agent chat step 8, ADR-0538,
 * docs/features/agent-chat.md section 14.3): the events of the topic `run/<id>` folded, one at a
 * time, into a `LiveState` with the words so far, the steps the agent has taken and the calm note
 * the model gave. Pure: no DOM, no store, no clock, so each rule is tested alone.
 *
 * The words are kept as blocks, a stretch of paragraphs of 1,000 to 4,000 characters, so the one that is still
 * growing is the last and the others never change: the screen draws each block once and only the last
 * again, which is how a long reply costs the same per frame as a short one. Every event is read
 * against its schema as input from another thread, and what does not read stops the live view and
 * leaves the final answer, which holds the whole reply and replaces the streamed words, to show it.
 *
 * ```mermaid
 * flowchart LR
 *   EVENT["run.* event"] --> VERSION{"Known version?"}
 *   VERSION -->|"no"| REFUSED["refused: version"]
 *   VERSION -->|"yes"| READ{"Reads?"}
 *   READ -->|"no"| UNREAD["refused: unreadable"]
 *   READ -->|"yes"| ORDER{"Newer than the last?"}
 *   ORDER -->|"no"| SAME["ignored"]
 *   ORDER -->|"yes"| FOLD["words, steps, note, end"]
 * ```
 */
import { isHiddenCharacter, MAX_AGENT_ANSWER } from "@notorious/protocol";
import {
  MAX_RUN_STEPS,
  RUN_APPROVAL,
  RUN_END,
  RUN_EVENT_NAMES,
  RUN_NOTE,
  RUN_PROGRESS_VERSION,
  RUN_SNAPSHOT,
  RUN_STEP_END,
  RUN_STEP_START,
  RUN_STEP_TOUCH,
  RUN_TEXT,
} from "@notorious/protocol/runProgress";
import { check, ownField, type Schema } from "@notorious/validation";
import type { KindCount } from "./chatContext.ts";
import { type ApprovalCardState, closeOpenSteps, type StepLine } from "./chatSession.ts";

/**
 * Why the live view stopped following a run: its events come in a version this page does not know,
 * or one did not read. The final answer still shows the reply.
 */
export type LiveRefusal = "version" | "unreadable";

/**
 * A calm note the model gave: it is slow to start, or cannot do something.
 */
export type LiveNote = "waiting" | "no-tools" | "no-streaming-usage" | "no-streaming";

/**
 * A reply as it is while the run works.
 */
export interface LiveState {
  /**
   * The run's id: events of any other run are not its.
   */
  readonly run: string;
  /**
   * The board the run asked about, which its steps belong to; null for a chat outside a board.
   */
  readonly board: string | null;
  /**
   * The words so far, in blocks that together are exactly the words. Only the last can grow.
   */
  readonly blocks: readonly string[];
  /**
   * How many characters the blocks hold.
   */
  readonly length: number;
  /**
   * The steps the agent has taken, in order, none more than `MAX_RUN_STEPS`.
   */
  readonly steps: readonly StepLine[];
  /**
   * The approval card the run last told of (ADR-0541), or null before any.
   */
  readonly approval: ApprovalCardState | null;
  /**
   * The model's latest note, or null.
   */
  readonly note: LiveNote | null;
  /**
   * The number of the last event applied; an event numbered at or below it is not applied.
   */
  readonly at: number;
  /**
   * Whether the run said it ended.
   */
  readonly ended: boolean;
  /**
   * Why the view stopped following, or null.
   */
  readonly refused: LiveRefusal | null;
}

/**
 * The state of a run nothing has been heard of.
 */
export function startLive(run: string, board: string | null = null): LiveState {
  return {
    run,
    board,
    blocks: [],
    length: 0,
    steps: [],
    approval: null,
    note: null,
    at: 0,
    ended: false,
    refused: null,
  };
}

/**
 * What the board shows of the blocks a step names when the step is told: their kinds, as counts,
 * and the names of the first two. Read at once, since a block the step removes is gone afterward.
 */
export type StepResolver = (
  ids: readonly string[],
) => { readonly kinds: readonly KindCount[]; readonly names: readonly string[] };

/**
 * The words of a state as one string, for the final line and for tests.
 */
export function liveText(state: LiveState): string {
  return state.blocks.join("");
}

/**
 * `text` with the characters a person cannot see taken out, as the core cleans it: a carriage
 * return goes, tabs, spaces and new lines stay. The core cleans every piece already; this is the
 * page reading input from another thread again.
 */
export function cleanWords(text: string): string {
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
 * The least a block holds before a blank line may end it: shorter paragraphs are drawn together, so
 * a reply of many short paragraphs is a hundred blocks and not tens of thousands.
 */
export const MIN_BLOCK = 1_000;

/**
 * The most a block holds: a longer stretch with no blank line is cut at a space, so the block that
 * is drawn again with each event is never more than this and the chunk that arrived.
 */
export const MAX_BLOCK = 4_000;

/**
 * Where the block that begins at `start` of `words` ends. A blank line at or after `MIN_BLOCK`
 * characters ends it (with every new line that follows), the words ending first end it, and a
 * block that reaches `MAX_BLOCK` is cut at its last space, or at the limit when it has none, never
 * between the two halves of one character. Only the words up to the end are read, so a block
 * closed once is the same however many words come after it.
 */
function blockEnd(words: string, start: number): number {
  const limit = start + MAX_BLOCK;
  const blank = words.indexOf("\n\n", start + MIN_BLOCK - 2);
  if (blank >= 0 && blank + 2 <= limit) {
    let end = blank + 2;
    while (words.charCodeAt(end) === 10) end += 1;
    return end;
  }
  if (words.length - start <= MAX_BLOCK) return words.length;
  const space = Math.max(words.lastIndexOf(" ", limit - 1), words.lastIndexOf("\n", limit - 1));
  if (space > start + MIN_BLOCK) return space + 1;
  const last = words.charCodeAt(limit - 1);
  return last >= 0xd800 && last <= 0xdbff ? limit - 1 : limit;
}

/**
 * `words` cut into blocks (`blockEnd`), so the blocks joined are exactly the words.
 */
export function blocksOf(words: string): readonly string[] {
  const blocks: string[] = [];
  let start = 0;
  while (start < words.length) {
    const end = blockEnd(words, start);
    blocks.push(words.slice(start, end));
    start = end;
  }
  return blocks;
}

/**
 * `blocks` with `chunk` after them: only the last block is joined with the chunk and cut again, so
 * the earlier ones keep their identity.
 */
export function appendBlocks(blocks: readonly string[], chunk: string): readonly string[] {
  if (chunk === "") return blocks;
  const last = blocks.at(-1) ?? "";
  return [...blocks.slice(0, -1), ...blocksOf(last + chunk)];
}

/**
 * How a step ended, as a step line's state.
 */
const STEP_STATES: ReadonlyMap<string, StepLine["state"]> = new Map<string, StepLine["state"]>([
  ["done", "done"],
  ["refused", "refused"],
  ["failed", "failed"],
  ["closed", "closed"],
]);

/**
 * The part of an event that says which run it is and where in the run it came.
 */
interface Numbered {
  readonly run: string;
  readonly at: number;
}

/**
 * Reads `data` against `schema` and folds it into `state` with `fold`: an event that does not read
 * stops the live view; one of another run, or numbered at or below the last applied, changes
 * nothing.
 */
function follow<Event extends Numbered>(
  state: LiveState,
  schema: Schema<Event>,
  name: string,
  data: unknown,
  fold: (state: LiveState, event: Event) => LiveState,
): LiveState {
  const read = check(schema, data, name);
  if (!read.ok) return { ...state, refused: "unreadable" };
  const event = read.value;
  if (event.run !== state.run || event.at <= state.at) return state;
  return fold({ ...state, at: event.at }, event);
}

/**
 * Applies one event of the run's topic to `state`: the same object when the event is not for this
 * run, is one already applied or is not one this version has, and a state that follows no more
 * when its version is unknown or it does not read.
 */
export function applyRunEvent(
  state: LiveState,
  name: string,
  data: unknown,
  resolve?: StepResolver,
): LiveState {
  if (state.refused !== null || state.ended) return state;
  if (!RUN_EVENT_NAMES.some((known) => known === name)) return state;
  // The version is read before the rest, since another version may shape the rest differently.
  if (ownField(data, "version") !== RUN_PROGRESS_VERSION) return { ...state, refused: "version" };
  switch (name) {
    case "run.text":
      return follow(state, RUN_TEXT, name, data, (now, event) => withWords(now, event.text));
    case "run.step.start":
      return follow(
        state,
        RUN_STEP_START,
        name,
        data,
        (now, event) => withStepStart(now, event.step, event.name),
      );
    case "run.step.touch":
      return follow(
        state,
        RUN_STEP_TOUCH,
        name,
        data,
        (now, event) => withStepAbout(now, event, resolve),
      );
    case "run.step.end":
      return follow(
        state,
        RUN_STEP_END,
        name,
        data,
        (now, event) => withStepEnd(now, event.step, event.outcome, event.sentence),
      );
    case "run.note":
      return follow(state, RUN_NOTE, name, data, (now, event) => ({ ...now, note: event.note }));
    case "run.approval":
      return follow(state, RUN_APPROVAL, name, data, (now, event) => ({
        ...now,
        approval: cardOf(now.approval, event.request, event.status, event.steps),
      }));
    // The turn's end closes every step the run left open, so none reads as running for ever.
    case "run.end":
      return follow(state, RUN_END, name, data, (now) => ({
        ...now,
        steps: closeOpenSteps(now.steps),
        ended: true,
      }));
    default:
      return follow(state, RUN_SNAPSHOT, name, data, (now) => now);
  }
}

/**
 * The card after an event: a request the card already is takes the event's state; a different
 * request replaces it, once the card it replaces is over (a second request is the next card of the
 * turn, so the first stays on show as the line it became only until then). Steps are plain call
 * ids, at most as many as the run has told.
 */
function cardOf(
  card: ApprovalCardState | null,
  request: string,
  status: ApprovalCardState["status"],
  steps: readonly string[],
): ApprovalCardState {
  // A card that has been answered does not go back to waiting: an event is only ever newer, and an
  // answered request that is told waiting again is a stale event.
  if (card !== null && card.request === request && card.status !== "waiting") return card;
  return { request, status, steps: steps.filter((step) => step.length > 0 && step.length <= 128) };
}

/**
 * `state` with `text` added to its words, as far as a reply may be.
 */
function withWords(state: LiveState, text: string): LiveState {
  const room = MAX_AGENT_ANSWER - state.length;
  const clean = cleanWords(text.length > room ? text.slice(0, Math.max(0, room)) : text);
  if (clean === "") return state;
  return {
    ...state,
    blocks: appendBlocks(state.blocks, clean),
    length: state.length + clean.length,
    // Words arriving mean the model is no longer slow to start.
    note: state.note === "waiting" ? null : state.note,
  };
}

/**
 * `state` with step `id` begun, called `name`: not one whose id is already a step, and not past the
 * limit.
 */
function withStepStart(state: LiveState, id: string, name: string): LiveState {
  if (state.steps.length >= MAX_RUN_STEPS || state.steps.some((step) => step.id === id)) {
    return state;
  }
  return {
    ...state,
    steps: [...state.steps, { id, name, state: "running", board: state.board, run: state.run }],
  };
}

/**
 * `state` with what step `event.step` is about: only a step that is running and has been told
 * nothing yet takes it, once. The ids are the model's, so only plain ones are kept; the board is
 * asked at once what it draws for them.
 */
function withStepAbout(
  state: LiveState,
  event: {
    readonly step: string;
    readonly tool: string;
    readonly title: string;
    readonly ids: readonly string[];
    readonly total: number;
    readonly label: string;
    readonly kind: string;
  },
  resolve: StepResolver | undefined,
): LiveState {
  const index = state.steps.findIndex((step) => step.id === event.step);
  const step = state.steps[index];
  if (step === undefined || step.state !== "running" || step.about !== undefined) return state;
  const ids = event.ids.filter((id) => PLAIN_ID.test(id));
  const seen = resolve === undefined || ids.length === 0 ? NOTHING_SEEN : resolve(ids);
  const about = {
    tool: event.tool,
    title: cleanWords(event.title),
    ids,
    total: Math.max(event.total, ids.length),
    label: cleanWords(event.label),
    kind: PLAIN_KIND.test(event.kind) ? event.kind : "",
    kinds: seen.kinds,
    names: seen.names.map(cleanWords),
  };
  return { ...state, steps: state.steps.with(index, { ...step, about }) };
}

/**
 * What an id of a block looks like, as the core reads it; the page reads it again.
 */
const PLAIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A kind of block as a word.
 */
const PLAIN_KIND = /^[A-Za-z]{1,24}$/;

/**
 * What the board shows of ids it was not asked about.
 */
const NOTHING_SEEN = { kinds: [], names: [] } as const;

/**
 * `state` with step `id` ended as `outcome`: only a step that is running ends, once.
 */
function withStepEnd(state: LiveState, id: string, outcome: string, sentence: string): LiveState {
  const index = state.steps.findIndex((step) => step.id === id);
  const step = state.steps[index];
  if (step === undefined || step.state !== "running") return state;
  const ended = STEP_STATES.get(outcome) ?? "failed";
  return {
    ...state,
    steps: state.steps.with(index, { ...step, state: ended, sentence: cleanWords(sentence) }),
  };
}

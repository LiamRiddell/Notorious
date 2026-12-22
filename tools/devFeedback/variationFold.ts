/**
 * @module
 * Reading a thread's variation events into its state (ADR-0639): the events a thread's files hold,
 * the fold of them in name order, and the page's reading of the fold. Pure, with no file access, so
 * the overlay's stories and tests use it as the server does.
 */
import { type Infer, number, object, oneOf, optional, text } from "@notorious/validation";
import {
  roundSchema,
  type StoredRound,
  VARIATION_LIMITS,
  type VariationKit,
} from "./variations.ts";
import { roundLabels, shownVariations, type VariationSet } from "./variationSet.ts";

/**
 * The kinds of thing that happen to a thread's variations.
 */
export const VARIATION_EVENT_KINDS = [
  "round",
  "rows",
  "refused",
  "pick",
  "applied",
  "unapplied",
  "revise",
  "discard",
] as const;

const instant = text({ min: 20, max: 30, pattern: /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/ });

/**
 * One file: what happened, when, and the fields of its kind.
 */
export const variationEventSchema = object({
  kind: oneOf(VARIATION_EVENT_KINDS),
  at: instant,
  round: optional(number({ min: 1, max: VARIATION_LIMITS.rounds, whole: true })),
  index: optional(number({ min: 0, max: VARIATION_LIMITS.variations, whole: true })),
  stored: optional(roundSchema),
  reason: optional(text({ max: VARIATION_LIMITS.note * 2 })),
  note: optional(text({ max: VARIATION_LIMITS.note })),
});

/**
 * One event file.
 */
export type VariationEvent = Infer<typeof variationEventSchema>;

/**
 * The thread's variations folded from its files, before the page's reading is built.
 */
export interface FoldedVariations {
  readonly phase: VariationSet["phase"];
  readonly rounds: readonly StoredRound[];
  readonly reason?: string;
  /**
   * How many variations a streamed round is still to bring: the number asked for less the rows so
   * far (0 when every row is in), while the round has not been closed by its `round` event. Absent
   * otherwise.
   */
  readonly arriving?: number;
  readonly picked?: { readonly round: number; readonly index: number };
  /**
   * The note and starting variation of a revise that no round has answered yet.
   */
  readonly pendingRevise?: {
    readonly note: string;
    readonly from: number;
    readonly round: number;
  };
}

/**
 * What the fold carries from one event to the next.
 */
interface FoldState {
  readonly rounds: StoredRound[];
  phase: FoldedVariations["phase"];
  reason: string | undefined;
  picked: FoldedVariations["picked"];
  pendingRevise: FoldedVariations["pendingRevise"];
  /**
   * The last round is still streaming while rows have arrived and no `round` event has closed it.
   */
  arriving: number | undefined;
}

/**
 * Puts `stored` in the list: it replaces the round that is streaming, else it is a new round.
 */
function place(state: FoldState, stored: StoredRound): boolean {
  const streaming = state.arriving !== undefined && state.rounds.at(-1)?.round === stored.round;
  if (streaming) state.rounds[state.rounds.length - 1] = stored;
  else state.rounds.push(stored);
  return streaming;
}

/**
 * Folds one event into the state: a round or a refusal replaces what came before, and a pick or
 * revise only counts while the round is ready.
 */
function foldEvent(state: FoldState, event: VariationEvent): void {
  if (event.kind === "rows" && event.stored !== undefined) {
    // The rows so far stand in for the round: a pick can already be made from them.
    place(state, event.stored);
    state.arriving = Math.max((event.index ?? 0) - event.stored.variations.length, 0);
    // Rows of a round newer than the one a revise was made on answer that revise.
    const answers = state.pendingRevise === undefined ||
      event.stored.round > state.pendingRevise.round;
    if (answers) state.pendingRevise = undefined;
    if (state.phase !== "picked") state.phase = answers ? "ready" : "generating";
    state.reason = undefined;
  } else if (event.kind === "round" && event.stored !== undefined) {
    const picked = state.picked;
    const wasPicked = state.phase === "picked" && picked !== undefined &&
      picked.index <= event.stored.variations.length;
    // A pick made on a row that had arrived survives the closing round.
    const keep = place(state, event.stored) && wasPicked;
    state.arriving = undefined;
    // A revise asked for while this round was still being written waits for the loop to answer it.
    const waiting = state.pendingRevise !== undefined &&
      state.pendingRevise.round >= event.stored.round;
    state.phase = keep ? "picked" : waiting ? "generating" : "ready";
    state.reason = undefined;
    if (!keep) state.picked = undefined;
    if (!waiting) state.pendingRevise = undefined;
  } else if (event.kind === "refused") {
    foldRefusal(state, event.reason);
  } else if (event.kind === "pick" && state.phase === "ready") {
    state.phase = "picked";
    state.picked = { round: event.round ?? state.rounds.length, index: event.index ?? 1 };
  } else if (event.kind === "applied" && state.phase === "picked") {
    state.phase = "applied";
  } else if (event.kind === "unapplied" && state.phase === "picked") {
    // The run wrote nothing, so the round is shown again, with the words that say so.
    state.phase = "ready";
    state.picked = undefined;
    state.reason = event.reason;
  } else if (event.kind === "revise" && state.phase === "ready") {
    state.phase = "generating";
    state.reason = undefined;
    state.pendingRevise = {
      note: event.note ?? "",
      from: event.index ?? 0,
      round: event.round ?? state.rounds.length,
    };
  } else if (event.kind === "discard") {
    state.phase = "discarded";
  }
}

/**
 * Folds a refusal. One that ends a round still streaming keeps the rows already shown and says the
 * rest failed; a refused revise leaves the rounds the owner already has and says so.
 */
function foldRefusal(state: FoldState, reason: string | undefined): void {
  if (state.arriving !== undefined) {
    state.arriving = undefined;
    if (state.phase !== "picked") state.phase = "ready";
  } else {
    state.phase = state.pendingRevise !== undefined && state.rounds.length > 0
      ? "ready"
      : "refused";
  }
  state.reason = reason;
  state.pendingRevise = undefined;
}

/**
 * Folds events, oldest first, into the state of a thread's variations.
 */
export function foldVariations(events: readonly VariationEvent[]): FoldedVariations {
  const state: FoldState = {
    rounds: [],
    phase: "none",
    reason: undefined,
    picked: undefined,
    pendingRevise: undefined,
    arriving: undefined,
  };
  // Fold the events in name order. A discard is the end: a round that arrives after it, from a run
  // still going, is ignored.
  for (const event of events) {
    if (state.phase !== "discarded") foldEvent(state, event);
  }
  const { rounds, phase, reason, arriving, picked, pendingRevise } = state;
  return {
    phase,
    rounds,
    ...(reason === undefined ? {} : { reason }),
    ...(arriving === undefined ? {} : { arriving }),
    ...(picked === undefined ? {} : { picked }),
    ...(pendingRevise === undefined ? {} : { pendingRevise }),
  };
}

/**
 * The page's reading of folded variations: one round with its stylesheets, built against the kit,
 * and the list of every round. `round` names the round to show; the newest is shown when it is
 * not given or the thread has no such round.
 */
export function variationSetOf(
  threadId: string,
  folded: FoldedVariations,
  kit: VariationKit,
  round?: number,
): VariationSet {
  const latest = folded.rounds.at(-1);
  // The round asked for, or the newest; labels follow from every round so a round is named after its base.
  const shownRound = folded.rounds.find((stored) => stored.round === round) ?? latest;
  const labels = roundLabels(folded.rounds);
  const shown = shownRound === undefined ? [] : shownVariations(
    threadId,
    shownRound,
    kit,
    labels[folded.rounds.indexOf(shownRound)] ?? [],
  );
  const labelOf = (stored: StoredRound): string | undefined => {
    if (stored.from === undefined) return undefined;
    if (stored.from === 0) return "Original";
    const before = folded.rounds.findIndex((each) =>
      each.round === (stored.fromRound ?? stored.round - 1)
    );
    return labels[before]?.[stored.from - 1];
  };
  const fromLabel = shownRound === undefined ? undefined : labelOf(shownRound);
  return {
    phase: folded.phase,
    round: shownRound?.round ?? 0,
    latest: latest?.round ?? 0,
    rounds: folded.rounds.map((stored) => {
      const from = labelOf(stored);
      return {
        round: stored.round,
        ...(stored.note === undefined ? {} : { note: stored.note }),
        ...(from === undefined ? {} : { fromLabel: from }),
        count: stored.variations.length,
      };
    }),
    ...(folded.reason === undefined ? {} : { reason: folded.reason }),
    ...(shownRound?.note === undefined ? {} : { note: shownRound.note }),
    ...(shownRound?.from === undefined ? {} : { from: shownRound.from }),
    ...(fromLabel === undefined ? {} : { fromLabel }),
    ...(folded.picked === undefined ? {} : { picked: folded.picked.index }),
    ...(folded.arriving === undefined ? {} : { arriving: folded.arriving }),
    variations: shown,
    refused: shownRound?.refused ?? [],
  };
}

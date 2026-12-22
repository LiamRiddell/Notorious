/**
 * @module
 *
 * The limits, client shape and records the board actor works with.
 */
import {
  type BoardOperation,
  type Peer,
  type PresenceEntry,
  type ServerMessage,
} from "@notorious/protocol";
import { WriterHistory } from "./history.ts";
import type { Undoes } from "./textSequence.ts";
import { type Expectations } from "./undoExpectations.ts";

/**
 * How changes are batched: at most one batch per frame at 60 Hz.
 */
export const BATCH_MS = 16;

/**
 * How many commands a writer may send in a burst before it must wait.
 */
export const RATE_BURST = 200;

/**
 * How fast a writer's burst refills, in commands per second.
 */
export const RATE_PER_SECOND = 100;

/**
 * The most runs of one plan a writer's `planned` keeps (ADR-0172): a discard of 500,000
 * commands runs in 1,000 parts.
 */
export const MAX_PLANNED_RUNS = 1_000;

/**
 * The fewest blocks a board holds for the actor to read them ahead in idle time: a smaller board
 * reads them in the first command that needs them faster than a timer fires (#1520, ADR-0348).
 */
export const READ_AHEAD_MIN_BLOCKS = 1_000;

/**
 * How long one slice of reading ahead lasts, so a message that arrives between two slices is
 * answered after at most one.
 */
export const READ_AHEAD_SLICE_MS = 1;

/**
 * How long the actor waits between one slice of reading ahead and the next, in milliseconds.
 */
export const READ_AHEAD_PAUSE_MS = 2;

/**
 * A connected writer, as the actor sees it: its thread (an agent's session, none for a person), and
 * whether it is a host's own `grouped` connection whose runs may carry a group link (ADR-0505).
 */
export interface ActorClient {
  readonly peer: Peer;
  readonly thread?: string | null;
  readonly grouped?: boolean;
  readonly holder?: string | null;
  send(message: ServerMessage): void;
}

/**
 * A subscribed writer: who they are, where they point, their budget and their undo history.
 */
export interface Member {
  readonly client: ActorClient;
  readonly history: WriterHistory;
  presence: PresenceEntry;
  lastActivity: number;
  /**
   * When the writer last had a new floating emoji accepted (#984).
   */
  floatedAt: number;
  tokens: number;
  refilledAt: number;
  /**
   * The change this writer's last planned runs were planned at, and the changes they made:
   * those are not in the way of the next run of the same plan (ADR-0172).
   */
  planned: { readonly at: number; readonly seqs: Set<number> } | null;
  /**
   * For an agent: when it last brought each person, by their session, so it brings the same
   * person at most once every BRING_AGAIN_MS (#184, ADR-0227).
   */
  readonly broughtAt: Map<string, number>;
  // For an agent: the bytes its changes added since its last answer (#1755).
  written: number;
}

/**
 * A change the actor applied: the edits that undo it, its number, and what the fields its undo
 * sets back read just after it.
 */
export interface Applied {
  readonly inverse: BoardOperation[];
  readonly seq: number;
  readonly expectations: Expectations;
}

/**
 * An undo entry's edits as they apply now, the changes they undo (for the text log, ADR-0171),
 * and who made the later changes they leave alone.
 */
export interface Current {
  readonly operations: BoardOperation[];
  readonly undoes: Undoes;
  readonly kept: readonly (string | null)[];
}

/**
 * How a run is kept: its note, its edit session and the change it was planned at (ADR-0172).
 */
export interface RunOptions {
  readonly note: string | null;
  readonly group: string | null;
  readonly plannedAt: number | null;
}

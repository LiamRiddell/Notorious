/**
 * @module
 * A board's timeline as the page reads it through the Core API (`replay.timeline`, #453): one
 * change and the window of changes one read asks for. The reader (`HistoryReader` in
 * boardRecord.ts) is the page's, as the change log it reads is the core's; the history plugin
 * draws what it reads as the History panel's lane graph (`@notorious/plugin-history`, ADR-0378).
 */
import type { ChangeCounts } from "@notorious/protocol";

/**
 * One change of the timeline, as `replay.timeline` lists it.
 */
export interface TimelineChange {
  readonly index: number;
  readonly time: number;
  readonly author:
    | { readonly kind: "person" | "agent"; readonly name: string }
    | null;
  readonly note: string | null;
  readonly thread: string | null;
  /**
   * How many blocks and lines it added, changed and removed.
   */
  readonly counts: ChangeCounts;
  /**
   * The name the vault's ledger gives the device that signed the change, or null when it has none
   * or the ledger vouches for no device: authorship is the device's word (ADR-0404 §4).
   */
  readonly device?: string | null;
  /**
   * Whether that device is the one the board is open on. Missing when the ledger vouches for none.
   */
  readonly thisDevice?: boolean;
}

/**
 * The most changes one `replay.timeline` page holds, which a request never exceeds.
 */
export const TIMELINE_WINDOW = 500;

/**
 * The first change of the window to ask the timeline for, given how many changes the history
 * holds: the newest TIMELINE_WINDOW.
 */
export function windowStart(total: number): number {
  return Number.isSafeInteger(total) && total > TIMELINE_WINDOW ? total - TIMELINE_WINDOW : 0;
}

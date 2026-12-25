/**
 * @module
 * Works out how to put a board back as it was at one point of its history (#454, ADR-0244),
 * from the board's history as a replay index holds it. The answer is a list of board commands
 * that, run as one change by the person who asked, turn the board as it is now into the board as
 * it was then, and a count of the blocks and connectors that would be added, changed and removed
 * for the person to confirm first. Restoring is a new change, so history is never rewritten.
 *
 * It reuses the discard plan's machinery (ADR-0055): every block and connector touched after the
 * point is claimed as it was at the point, and nothing is spoiled, so each part of each one goes
 * back. A block and a connector the history never touched after the point stay as they are.
 *
 * ```mermaid
 * flowchart LR
 *   INDEX["Replay index"] -->|"touched after the point"| CLAIMS["Claims, all from the point"]
 *   CLAIMS --> PLAN["Discard plan writer<br/>the commands, in the order the board accepts"]
 *   PLAN --> COUNTS["Added, changed and removed<br/>for the confirmation"]
 * ```
 */
import type { CommandCall, Playhead, Reactor } from "@notorious/protocol";
import type { ReplayIndex } from "./replayIndex.ts";
import { Claims } from "./discardClaims.ts";
import type { DiscardPlan } from "./discardPlan.ts";
import { planClaims } from "./threadDiscard.ts";

/**
 * How many blocks or connectors a restore would add, change and remove.
 */
export interface RestoreCounts {
  readonly added: number;
  readonly changed: number;
  readonly removed: number;
}

/**
 * How to put a board back as it was at one point.
 */
export interface RestorePlan
  extends Omit<DiscardPlan, "changes" | "restored" | "connectorsRestored"> {
  /**
   * The change the board is put back to, -1 for before its first change.
   */
  readonly point: number;
  /**
   * True when the playhead was outside the history and was moved to its edge.
   */
  readonly clamped: boolean;
  /**
   * When that change was made, 0 for before the first change.
   */
  readonly time: number;
  /**
   * The note the change carries, naming the point.
   */
  readonly note: string;
  readonly blocks: RestoreCounts;
  readonly connectors: RestoreCounts;
}

/**
 * The note a restore to change `point` made at `time` carries.
 */
export function restoreNote(point: number, time: number): string {
  if (point < 0) return "Restored the board to before its first change";
  const when = time > 0 ? ` of ${new Date(time).toISOString()}` : "";
  return `Restored the board to change ${point + 1}${when}`;
}

/**
 * The field `key` of a command's input, or undefined when the input is no object or lacks it.
 */
function fieldOf(input: unknown, key: string): unknown {
  return typeof input === "object" && input !== null && Object.hasOwn(input, key)
    ? Reflect.get(input, key)
    : undefined;
}

/**
 * The ids a command names, in its `id` or its `ids`.
 */
function namedIds(call: CommandCall): string[] {
  const ids = fieldOf(call.input, "ids");
  return (Array.isArray(ids) ? ids : [fieldOf(call.input, "id")]).filter(
    (id): id is string => typeof id === "string",
  );
}

/**
 * The id a block add or a connector add names.
 */
function addedId(call: CommandCall): string[] {
  const id = call.command === "board.block.add"
    ? fieldOf(fieldOf(call.input, "block"), "id")
    : fieldOf(call.input, "id");
  return typeof id === "string" ? [id] : [];
}

/**
 * Counts what `calls` add, change and remove among the items `addCommand`, `removeCommand` and
 * the commands `others` select: an item added and removed is changed (a block swapped for another
 * kind, a connector put back differently), and one only touched by a follow-up is not counted
 * twice.
 */
function countOf(
  calls: readonly CommandCall[],
  addCommand: string,
  removeCommand: string,
  others: (command: string) => boolean,
  goneWithEnds: Iterable<string> = [],
): RestoreCounts {
  const added = new Set<string>();
  // A connector whose end block is removed goes with it, with no command of its own.
  const removed = new Set<string>(goneWithEnds);
  const touched = new Set<string>();
  for (const call of calls) {
    if (call.command === addCommand) addedId(call).forEach((id) => added.add(id));
    else if (call.command === removeCommand) namedIds(call).forEach((id) => removed.add(id));
    else if (others(call.command)) namedIds(call).forEach((id) => touched.add(id));
  }
  const swapped = [...added].filter((id) => removed.has(id));
  const changed = new Set([...touched, ...swapped]);
  for (const id of added) if (!removed.has(id)) changed.delete(id);
  for (const id of removed) if (!added.has(id)) changed.delete(id);
  return {
    added: added.size - swapped.length,
    changed: changed.size,
    removed: removed.size - swapped.length,
  };
}

/**
 * Works out how to put the board `index` holds back as it was after change `at` names, or before
 * its first change. A playhead outside the history is moved to its edge: past the last change
 * there is nothing to do, and the plan says so with no commands. A picture whose file is in `gone`
 * stays away.
 */
export function planRestore(
  index: ReplayIndex,
  at: Playhead,
  self: Reactor | null = null,
  gone: ReadonlySet<string> = new Set(),
): RestorePlan {
  const { index: point, clamped } = index.resolve(at);
  // Everything touched after the point is claimed as it was at the point; the plan writer
  // compares that with the board now and writes commands only where they differ.
  const claims = new Claims();
  const touched = index.touchedBetween(point, index.length - 1);
  for (const id of touched.blocks) claims.claimBlock(id, "exists", point);
  for (const id of touched.connectors) claims.claimConnector(id, point);
  const plan = planClaims(index, claims, self, 0, gone);
  const time = index.timeOf(point);
  return {
    calls: plan.calls,
    afterwards: plan.afterwards,
    kept: plan.kept,
    tagsLeftOut: plan.tagsLeftOut,
    layersLeftOut: plan.layersLeftOut,
    reactionsLeftOut: plan.reactionsLeftOut,
    pictures: plan.pictures,
    picturesLeftOut: plan.picturesLeftOut,
    point,
    clamped,
    time,
    note: restoreNote(point, time),
    blocks: countOf(
      plan.calls,
      "board.block.add",
      "board.block.remove",
      (command) => command.startsWith("board.block.") || command.startsWith("board.text."),
    ),
    connectors: countOf(
      plan.calls,
      "board.connector.add",
      "board.connector.remove",
      () => false,
      [...touched.connectors].filter((id) =>
        index.connectorFieldsAt(id, point) === null &&
        index.connectorFieldsAt(id, index.length - 1) !== null
      ),
    ),
  };
}

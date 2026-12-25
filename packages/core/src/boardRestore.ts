/**
 * @module
 * The pieces of restoring a board to a point of its history that need no board (#454,
 * ADR-0244): reading the point a command names, and the answer a plan or a run gives.
 */
import { ArgumentError } from "@notorious/validation/errors";
import type { BoardRestoreView, Playhead } from "@notorious/protocol";
import { picturesLeftOutView } from "./picturesLeftOut.ts";
import type { ReplayRestorePlan } from "./replayService.ts";

/**
 * The point a restore command names, by a change's number or by a time, exactly one of them.
 * Anything else is refused by name, so a restore never guesses which point was meant.
 */
export function restorePlayhead(input: unknown): Playhead {
  const field = (key: string): unknown =>
    typeof input === "object" && input !== null && Object.hasOwn(input, key)
      ? Reflect.get(input, key)
      : undefined;
  const index = field("index");
  const time = field("time");
  if (typeof index === "number" && time === undefined) return { index };
  if (typeof time === "number" && index === undefined) return { time };
  throw new ArgumentError({
    message: "name the point to go back to by `index` or by `time`, one of them",
    context: { argument: "index" },
  });
}

/**
 * Whether a plan has nothing to do: the board already is as it was at the point.
 */
export function isNothing(plan: ReplayRestorePlan): boolean {
  return plan.calls.length === 0 && plan.afterwards.length === 0;
}

/**
 * What a restore planned or did on `board`, as the Core API answers it. `restored` is true once
 * the plan ran and the board took it; `refused` says why it did not. The names of the tags and
 * layers left out, the count of reactions and the pictures left out are left out of the answer
 * when there is none.
 */
export function restoreView(
  board: string,
  plan: ReplayRestorePlan,
  outcome: { readonly restored: boolean; readonly refused: string | null },
): BoardRestoreView {
  const { tagsLeftOut, layersLeftOut, reactionsLeftOut } = plan;
  return {
    board,
    point: plan.point,
    time: plan.time,
    clamped: plan.clamped,
    nothing: isNothing(plan),
    blocks: { ...plan.blocks },
    connectors: { ...plan.connectors },
    kept: plan.kept,
    note: plan.note,
    restored: outcome.restored,
    refused: outcome.refused,
    ...(tagsLeftOut.length === 0 ? {} : { tagsLeftOut: [...tagsLeftOut] }),
    ...(layersLeftOut.length === 0 ? {} : { layersLeftOut: [...layersLeftOut] }),
    ...(reactionsLeftOut === 0 ? {} : { reactionsLeftOut }),
    ...picturesLeftOutView(plan.picturesLeftOut),
  };
}

/**
 * @module
 * What Fit height to content (`app.note.fit_height`, #3281, ADR-0087) does with some blocks: the
 * reshapes that store each fittable block at the height its card measured, and how many it left
 * alone for each reason a person can act on, so the screen says the real one. The height is
 * `fittedReshape`'s, the measurement the double click on a handle stored.
 */
import { blockDefinition } from "@notorious/model/blocks";
import { fittedReshape } from "./doubleClickInput.ts";
import type { Reshape } from "./inputHost.ts";
import type { SceneBlock } from "./blockSprite/spriteTypes.ts";

/**
 * What Fit height to content found for some blocks.
 */
export interface FitPlan {
  /**
   * The reshapes to store, one for each block fitted.
   */
  readonly changes: readonly Reshape[];
  /**
   * Whether the board is read only, which fits nothing.
   */
  readonly readOnly: boolean;
  /**
   * Fittable blocks left alone: locked in place, held by someone else, folded, or whose card was
   * never drawn.
   */
  readonly locked: number;
  readonly held: number;
  readonly folded: number;
  readonly unmeasured: number;
}

/**
 * What a plan reads of the scene: the blocks, who holds them, whether the board takes writes and
 * the height each card measured.
 */
export interface FitSource {
  block(id: string): SceneBlock | undefined;
  locked(id: string): boolean;
  lockedBy(id: string): string | undefined;
  readonly readOnly: boolean;
  contentHeight(id: string): number | undefined;
}

/**
 * The plan for `ids` over `source`, in the order given. A block whose kind's height is no minimum,
 * or that is not on the board (a prototype name too), is no candidate and is not counted. Nothing
 * is fitted on a read only board.
 */
export function fitPlanOf(source: FitSource, ids: readonly string[]): FitPlan {
  const counts = { locked: 0, held: 0, folded: 0, unmeasured: 0 };
  const changes: Reshape[] = [];
  const host = {
    rect: (id: string) => source.block(id),
    rules: (id: string) => blockDefinition(source.block(id)?.kind ?? ""),
    contentHeight: (id: string) => source.contentHeight(id),
  };
  for (const id of source.readOnly ? [] : ids) {
    const block = source.block(id);
    if (block === undefined || host.rules(id)?.resize !== "grows-with-content") continue;
    if (source.locked(id)) counts.locked++;
    else if (source.lockedBy(id) !== undefined) counts.held++;
    else if (block.collapsed) counts.folded++;
    else {
      const fitted = fittedReshape(host, id);
      if (fitted === undefined) counts.unmeasured++;
      else changes.push(fitted);
    }
  }
  return { changes, readOnly: source.readOnly, ...counts };
}

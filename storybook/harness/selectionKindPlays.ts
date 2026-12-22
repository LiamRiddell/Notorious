/// <reference lib="dom" />
/**
 * @module
 * The selection and the hover as they are drawn on each kind (#1807, ADR-0418), played on the real
 * board by the block's id: a block selected alone has its line where its kind's rule puts it, on the
 * block's edge or outset from it, following the corners the kind declares, with its handles; the
 * hover draws the same line, with the same offset and corners, and takes it away when the pointer
 * leaves; and two blocks selected draw one box round both. The rules are read from the same modules
 * the scene reads them from, so no kind is named here.
 */
import { drawingOf, rulesOf } from "@notorious/canvas";
import { blockDefinition } from "@notorious/model/blocks";
import { expectDefined, expectEqual, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, hoverOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Where block `id`'s selection line goes by its kind's rule: whether it stands outset from the
 * block, and the corner radius it follows, in board units.
 */
function ruleOf(state: HarnessState, id: string): { outset: boolean; radius: number } {
  const kind = expectDefined(state.block(id), `the block ${id}`).kind;
  const rules = rulesOf(blockDefinition(kind), drawingOf(kind));
  return { outset: rules.selectionOffset === "outset", radius: rules.selectionRadius };
}

/**
 * Block `id` hovered, then selected alone: its line is the one its kind's rule gives (outset or on
 * the edge, the radius its corners have) and it shows handles; the hover then draws the line with
 * the same offset and corners, and the empty board takes it away (for a kind whose middle is
 * the block; a frame and a drawing take the hover on their outline, which `hovers` leaves out).
 */
export async function kindDrawsItsSelectionAndHover(id: string, hovers = true): Promise<void> {
  const state = await settledHarness();
  const rule = ruleOf(state, id);
  const middle = expectDefined(state.blockOnScreen(id), `${id} on screen`);
  // At rest the pointer comes to the block: the hover is the line a press would select, with the
  // look of the selection's. A frame's inside and a stroke's gap are board, so they take no hover.
  if (hovers) {
    await hoverOnCanvas(state.canvas, middle);
    await waitUntil(() => (state.overlay()?.hover ?? null) !== null, "the hover line");
    const hover = expectDefined(state.overlay()?.hover ?? undefined, `${id}'s hover line`);
    expectEqual(hover.radius ?? 0, rule.radius, `${id}'s hover line follows its corners`);
    // The line fades in over duration-fast, so it is whole a little later.
    await waitUntil(() => (state.overlay()?.hover?.alpha ?? 1) > 0.99, `${id}'s hover line whole`);
    await hoverOnCanvas(state.canvas, { x: 2, y: 2 });
    await waitUntil(
      () =>
        (state.overlay()?.hover ?? null) === null || (state.overlay()?.hover?.alpha ?? 1) < 0.01,
      "the hover line gone",
    );
  }
  state.select([id]);
  await animationFrames(4);
  const overlay = expectDefined(state.overlay() ?? undefined, "the overlay");
  const line = expectDefined(overlay.outlines[0], `${id}'s selection line`);
  expectEqual(line.outset === true, rule.outset, `${id}'s line is outset only as its rule says`);
  expectEqual(line.radius ?? 0, rule.radius, `${id}'s line follows its corners`);
  expectTrue(overlay.handles.length > 0, `${id} selected shows its handles`);
}

/**
 * Blocks `ids` selected together draw one box round all of them with no line of their own, and the
 * box is round every one.
 */
export async function manyKindsShareOneBox(ids: readonly string[]): Promise<void> {
  const state = await settledHarness();
  state.select(ids);
  await animationFrames(4);
  const overlay = expectDefined(state.overlay() ?? undefined, "the overlay");
  const box = expectDefined(overlay.box ?? undefined, "the one box of many");
  for (const id of ids) {
    const block = expectDefined(state.block(id), id);
    expectTrue(
      box.x <= block.x + 0.5 && box.y <= block.y + 0.5 &&
        box.x + box.w >= block.x + block.w - 0.5 &&
        box.y + box.h >= block.y + block.h - 0.5,
      `the box is round ${id}`,
    );
  }
}

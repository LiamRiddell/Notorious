/// <reference lib="dom" />
/**
 * @module
 * Play steps for flipping (#163, ADR-0218): Shift+H on the arrow and the triangle swaps them, each
 * drawn mirrored on the canvas and in the kit's cards, the line between them moving to the other
 * sides, as one change that one Ctrl+Z takes back; Shift+V flips them top to bottom in place of
 * that. A lone shape's menu offers no Flip row, which is held for the alpha (ADR-0421); the lone
 * sticky's menu offers none either, and Shift+H on it types a capital H into it.
 */
import { expectDefined, expectEqual, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { FLIP_ARROW, FLIP_STICKY, FLIP_TRIANGLE } from "./flipFixtures.ts";
import { animationFrames, clickOnCanvas, pressKey, rightClickOnCanvas } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { menuOpen, openMenuLabels } from "./menuPlays.ts";
import { runsSince, toolbarControls, toolbarShown } from "./toolbarPlays.ts";

/**
 * Each block of `ids` as `x, y, flipX, flipY`, the flags false when left out.
 */
function placed(state: HarnessState, ids: readonly string[]): string {
  return ids.map((id) => {
    const block = state.block(id);
    return `${block?.x},${block?.y},${block?.flipX === true},${block?.flipY === true}`;
  }).join(" ");
}

/**
 * The kit card of shape `id` says it is drawn mirrored that way (`horizontal`, `vertical`,
 * `both`), or `""` when it is not.
 */
function cardFlip(id: string): string {
  const card = document.querySelector(`[data-block="${id}"] [data-shape]`);
  return card?.getAttribute("data-flip") ?? "";
}

/**
 * The middle of a block on the screen.
 */
function middleOf(state: HarnessState, id: string) {
  return expectDefined(state.blockOnScreen(id), `${id} on screen`);
}

/**
 * Selects the arrow and the triangle together.
 */
async function selectPair(state: HarnessState): Promise<void> {
  state.select([FLIP_ARROW.id, FLIP_TRIANGLE.id]);
  await animationFrames(2);
}

/**
 * Shift+H swaps the arrow and the triangle, mirrored, the line's ends on the other sides; one
 * Ctrl+Z puts everything back; Shift+V then mirrors them top to bottom where they are.
 */
export async function flipPairByKey(): Promise<void> {
  const state = await settledHarness();
  expectTrue(state.kitCardsDrawn(), "the kit's cards drawn at this zoom");
  const ids = [FLIP_ARROW.id, FLIP_TRIANGLE.id];
  await selectPair(state);
  const from = state.log().length;
  await pressKey("H", { shiftKey: true });
  await waitUntil(
    () => placed(state, ids) === "200,0,true,false 0,0,true,false",
    "the arrow and the triangle swapped and flipped",
  );
  expectSameList(runsSince(state, from), ["board.block.flip"], "one change");
  await waitUntil(
    () => cardFlip(FLIP_ARROW.id) === "horizontal",
    "the arrow's card mirrored",
  );
  const line = expectDefined(
    state.connectors().find((each) => each.id === "line-pair"),
    "line",
  );
  expectEqual(
    [line.fromAnchor, line.toAnchor].join(),
    "left,right",
    "the line's ends swapped",
  );
  // One Ctrl+Z takes the whole flip back.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => placed(state, ids) === "0,0,false,false 200,0,false,false",
    "the arrow and the triangle back where they were",
  );
  await waitUntil(
    () => cardFlip(FLIP_ARROW.id) === "",
    "the arrow's card the right way round",
  );
  // Shift+V mirrors them top to bottom; side by side, they keep their places.
  await selectPair(state);
  await pressKey("V", { shiftKey: true });
  await waitUntil(
    () => placed(state, ids) === "0,0,false,true 200,0,false,true",
    "both flipped top to bottom in place",
  );
  await waitUntil(
    () => cardFlip(FLIP_TRIANGLE.id) === "vertical",
    "the triangle's card mirrored",
  );
}

/**
 * A lone shape's menu has Arrange and no Flip row, since the rows are held for the alpha and
 * placed in no menu (ADR-0421, #3069), and the menu's Arrange and the rows around it stay. The
 * sticky's menu has none either, and Shift+H on the sticky types an H into it.
 */
export async function flipFromTheMenu(): Promise<void> {
  const state = await settledHarness();
  await rightClickOnCanvas(state.canvas, middleOf(state, FLIP_TRIANGLE.id));
  await waitUntil(menuOpen, "the triangle's menu");
  expectSameList(
    state.selection(),
    [FLIP_TRIANGLE.id],
    "the right-clicked shape selected",
  );
  const labels = openMenuLabels();
  expectTrue(labels.includes("Arrange"), "the menu has Arrange");
  for (const held of ["Flip horizontal", "Flip vertical"]) {
    expectTrue(!labels.includes(held), `no ${held} row, the rows are held`);
  }
  const before = placed(state, [FLIP_TRIANGLE.id]);
  await pressKey("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
  expectEqual(placed(state, [FLIP_TRIANGLE.id]), before, "the triangle where it was");
  // The sticky's menu offers no flip.
  await rightClickOnCanvas(state.canvas, middleOf(state, FLIP_STICKY.id));
  await waitUntil(menuOpen, "the sticky's menu");
  expectTrue(
    !openMenuLabels().includes("Flip horizontal"),
    "no flip for a sticky",
  );
  await pressKey("Escape");
  await waitUntil(() => !menuOpen(), "the sticky's menu closed");
  // Shift+H on the lone sticky types into it rather than flipping anything.
  await clickOnCanvas(state.canvas, middleOf(state, FLIP_STICKY.id));
  await animationFrames(2);
  const from = state.log().length;
  await pressKey("H", { shiftKey: true });
  await waitUntil(
    () => state.edit().block === FLIP_STICKY.id,
    "the sticky open for typing",
  );
  expectSameList(
    runsSince(state, from).filter((name) => name === "board.block.flip"),
    [],
    "no flip",
  );
  expectEqual(
    placed(state, [FLIP_STICKY.id]),
    "0,300,false,false",
    "the sticky where it was",
  );
}

/**
 * With Flip, Save style as preset and Layout held back (ADR-0421): the pair's toolbar offers other
 * controls and none for Layout, Shift+H is bound to nothing so the pair stays where it is and
 * nothing runs, and the triangle's right-click menu has no Flip or Save style as preset while it
 * keeps Copy style and Arrange. The menu is left open, so the picture shows it. A saved preset is
 * needed to see Apply preset, and the unit test of the open case covers that row.
 */
export async function flipHeld(): Promise<void> {
  const state = await settledHarness();
  const ids = [FLIP_ARROW.id, FLIP_TRIANGLE.id];
  // First the pair's toolbar and its keys, then the triangle's menu, left open for the picture.
  await selectPair(state);
  await waitUntil(toolbarShown, "the pair's toolbar");
  const controls = toolbarControls();
  expectTrue(controls.length > 0, "the toolbar offers controls");
  // Align shares the section's name ("layout.align") and stays; only the Layout control goes.
  expectTrue(controls.some((control) => control.endsWith(".align")), "Align stays on the bar");
  expectTrue(
    controls.every((control) => !control.endsWith(".layout")),
    `no Layout control, found ${
      controls.filter((control) => control.endsWith(".layout")).join(", ")
    }`,
  );
  const before = placed(state, ids);
  const from = state.log().length;
  await pressKey("H", { shiftKey: true });
  await animationFrames(4);
  expectEqual(placed(state, ids), before, "the pair did not move or flip");
  expectSameList(runsSince(state, from), [], "no command ran");
  await rightClickOnCanvas(state.canvas, middleOf(state, FLIP_TRIANGLE.id));
  await waitUntil(menuOpen, "the triangle's menu");
  const labels = openMenuLabels();
  for (const held of ["Flip", "Flip horizontal", "Flip vertical", "Save style as preset"]) {
    expectTrue(!labels.includes(held), `no ${held}`);
  }
  expectTrue(!labels.some((label) => /layout/i.test(label)), "no Layout row");
  expectTrue(labels.includes("Copy style") && labels.includes("Arrange"), "the rest stays");
}

/// <reference lib="dom" />
/**
 * @module
 * Select similar (#61, ADR-0217), on the board with two frames: no right-click menu places it
 * (ADR-0417, rule N1: a sticky's menu has the kind's own rows and the shared ones, and
 * `docs/product/alpha-held-back.md` lists the row as built but placed nowhere), so the story runs
 * the command. A sticky of another color is added to the frame, so the two ways the command
 * matches differ: by default (kind and color, as every sticky takes a fill) it selects the frame's
 * three light yellow stickies, and with `by` set to kind alone it selects the fourth too. Nothing
 * outside the frame is ever selected. The command palette's way to it is the stamps story's
 * (`thumbsUpCounted`), which draws the page chrome that carries it.
 */
import { expectDefined, expectSameList, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, pressKey, rightClickOnCanvas } from "./gestures.ts";
import { menuOpen, openMenuLabels } from "./menuPlays.ts";

/**
 * The frame's three stickies of the board's own color.
 */
const SAME_COLOR = ["sticky-one", "sticky-three", "sticky-two"];

/**
 * The sticky added in another color, in the same frame.
 */
const OTHER = "sticky-blue";

/**
 * Select similar on a sticky in a frame: its menu holds no Select similar row; the command selects
 * the three stickies of its color by default, and all four by kind alone; the extra sticky is then
 * taken away so the board is as the story's picture has it.
 */
export async function selectSimilarStickiesByCommand(): Promise<void> {
  const state = await settledHarness();
  await animationFrames(2);
  const at = expectDefined(state.blockOnScreen("sticky-two"), "the sticky on screen");
  await rightClickOnCanvas(state.canvas, at);
  await waitUntil(menuOpen, "the sticky's menu");
  expectTrue(!openMenuLabels().includes("Select similar"), "no menu row places Select similar");
  await pressKey("Escape");
  await waitUntil(() => !menuOpen(), "the menu closed");
  expectTrue(
    state.remote([{
      command: "board.block.add",
      input: {
        block: {
          id: OTHER,
          kind: "sticky",
          x: 340,
          y: 320,
          w: 200,
          h: 160,
          text: "Review",
          parent: "frame-sprint",
          style: { fill: "light_blue" },
        },
      },
    }]),
    "a sticky of another color added to the frame",
  );
  await waitUntil(() => state.block(OTHER) !== undefined, "the other sticky drawn");
  // By default: kind and color, so the light blue sticky is left out.
  state.select(["sticky-two"]);
  await waitUntil(() => state.selection().length === 1, "the sticky selected");
  state.run("board.selection.similar", {});
  await waitUntil(() => state.selection().length === 3, "the stickies of its color");
  expectSameList([...state.selection()].sort(), SAME_COLOR, "kind and color, nothing else");
  // By kind alone: the light blue sticky joins, and still nothing outside the frame.
  state.select(["sticky-one"]);
  await waitUntil(() => state.selection().length === 1, "one sticky selected again");
  state.run("board.selection.similar", { by: ["kind"] });
  await waitUntil(() => state.selection().length === 4, "the stickies by kind");
  expectSameList(
    [...state.selection()].sort(),
    [...SAME_COLOR, OTHER].sort(),
    "kind alone, the frame's four stickies and nothing else",
  );
  // The extra sticky goes, leaving the board and the three selected as the picture has them.
  state.select([OTHER]);
  expectTrue(
    state.remote([{ command: "board.block.remove", input: { id: OTHER } }]),
    "the extra sticky removed",
  );
  await waitUntil(() => state.block(OTHER) === undefined, "the extra sticky gone");
  state.select(SAME_COLOR);
  await waitUntil(() => state.selection().length === 3, "the three selected");
}

/// <reference lib="dom" />
/**
 * @module
 * The play of the mixed board story (#159), which the performance probe's level of detail
 * scenarios run on (storybook/scripts/scenarioProbe.ts): the board loads whole, fits on the
 * screen with every block drawn by the scene and no kit card mounted, a connector still shows at
 * 2% zoom, and zoomed in to 100% the kit's cards draw the board again.
 */
import { NOTE } from "@notorious/model/blocks";
import { expectEqual, expectTrue, StoryCheckError } from "./assertions.ts";
import { animationFrames, waitForSteadyCamera } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";
import { MIXED_FRAME_CONNECTORS, MIXED_FRAMES } from "./mixedBoard.ts";
import { settledHarness } from "./boardPlays.ts";

/**
 * The colors drawn in the 3 by 3 pixels round the middle of the canvas.
 */
function colorsAtMiddle(state: HarnessState): string[] {
  const middle = {
    x: state.canvas.clientWidth / 2,
    y: state.canvas.clientHeight / 2,
  };
  const colors: string[] = [];
  for (const dy of [-1, 0, 1]) {
    for (const dx of [-1, 0, 1]) {
      colors.push(
        state.drawnColorAt({ x: middle.x + dx, y: middle.y + dy }).join(","),
      );
    }
  }
  return colors;
}

/**
 * A connector stays at least a pixel wide at 2% zoom: shown in the middle of the screen, the
 * pixels round its middle change when it is taken off the board.
 */
async function connectorShowsAtTwoPercent(state: HarnessState): Promise<void> {
  const [id, path] = [...state.connectorPaths()][0] ?? [];
  if (id === undefined || path === undefined) {
    throw new StoryCheckError("the mixed board has no connector");
  }
  const middle = {
    x: (path.start.x + path.end.x) / 2,
    y: (path.start.y + path.end.y) / 2,
  };
  // Center the camera on the connector's middle at 2%, then compare the pixels there before and
  // after the connector is taken off the board.
  const zoom = 0.02;
  state.setCamera({
    x: middle.x - state.canvas.clientWidth / 2 / zoom,
    y: middle.y - state.canvas.clientHeight / 2 / zoom,
    zoom,
  });
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(3);
  const shown = colorsAtMiddle(state);
  state.remote([{ command: "board.connectors.remove", input: { ids: [id] } }]);
  await animationFrames(3);
  const gone = colorsAtMiddle(state);
  expectTrue(
    shown.some((color, index) => color !== gone[index]),
    "a connector to show at 2% zoom",
  );
}

/**
 * The whole mixed board loads, fits with the scene drawing every block, shows its connectors at
 * 2%, and shows kit cards again at 100%.
 */
export async function mixedBoardFitsAndZooms(): Promise<void> {
  const state = await settledHarness();
  expectEqual(state.blocks().length, 10_000, "the blocks on the mixed board");
  expectEqual(
    state.connectors().length,
    MIXED_FRAMES * MIXED_FRAME_CONNECTORS,
    "the connectors on the mixed board",
  );
  state.fitBoard();
  await waitForSteadyCamera(() => state.camera());
  expectTrue(!state.kitCardsDrawn(), "the scene to draw the fitted board");
  expectEqual(
    document.querySelectorAll("[data-block]").length,
    0,
    "kit cards mounted when fitted",
  );
  await connectorShowsAtTwoPercent(state);
  const middle = state.blocks().find((block) => block.kind === NOTE.kind);
  if (middle === undefined) throw new StoryCheckError("the mixed board has no note");
  state.setCamera({ x: middle.x - 100, y: middle.y - 100, zoom: 1 });
  await waitForSteadyCamera(() => state.camera());
  expectTrue(state.kitCardsDrawn(), "the kit's cards to draw at 100%");
}

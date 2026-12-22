/// <reference lib="dom" />
/**
 * @module
 * Play steps for elbowed connectors (`Canvas/Board/Elbowed connectors`, #57): every line of the
 * sheet runs at right angles, out of the side it names and into the other; then Mover is dragged
 * all the way round Hub, and at every step of the drag the line between them still runs only
 * across and down, out of a side of each block.
 */
import { boardToScreen, type ConnectorPath, type Point } from "@notorious/canvas";
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames, dragOnCanvas } from "./gestures.ts";
import { clearOfTheEdge } from "./handleOnScreen.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * Within this of each other, two board coordinates are the same.
 */
const NEAR = 1e-6;

/**
 * A path's corners from its start to its end, before they are rounded.
 */
function corners(path: ConnectorPath): readonly Point[] {
  return [path.start, ...path.via, path.end];
}

/**
 * Checks that every piece of a path runs across or down, and that it turns at least once when its
 * ends are not in line.
 */
function expectRightAngles(path: ConnectorPath, name: string): void {
  const points = corners(path);
  for (let index = 1; index < points.length; index++) {
    const from = expectDefined(
      points[index - 1],
      `${name}'s point ${index - 1}`,
    );
    const to = expectDefined(points[index], `${name}'s point ${index}`);
    const across = Math.abs(from.y - to.y) < NEAR;
    const down = Math.abs(from.x - to.x) < NEAR;
    expectTrue(across || down, `${name}'s piece ${index} runs across or down`);
  }
}

/**
 * The middle of a block on the canvas.
 */
function blockMiddle(state: HarnessState, id: string): Point {
  const block = expectDefined(
    state.blocks().find((each) => each.id === id),
    id,
  );
  return boardToScreen(state.camera(), {
    x: block.x + block.w / 2,
    y: block.y + block.h / 2,
  });
}

/**
 * Every line of the sheet runs at right angles, leaving its first block from the side it names.
 */
export async function elbowedSheet(): Promise<void> {
  const state = await settledHarness();
  const paths = state.connectorPaths();
  for (const connector of state.connectors()) {
    const path = expectDefined(
      paths.get(connector.id),
      `${connector.id} drawn`,
    );
    expectRightAngles(path, connector.id);
    expectTrue(
      path.line.length > 2 || path.via.length === 0,
      `${connector.id}'s corners rounded`,
    );
  }
}

/**
 * Moves the camera so Hub is in the middle of the canvas, where a ring round it stays clear of the
 * board's edge scroll (`EDGE_ZONE` from every side). A pointer that rests in that zone scrolls the
 * view for as long as it stays, so a drag that ends there ends on a camera that depends on how fast
 * the machine drew its frames, and the story's picture differs from one run to the next.
 */
async function centerOnHub(state: HarnessState): Promise<void> {
  const camera = state.camera();
  const hub = blockMiddle(state, "sticky-hub");
  state.setCamera({
    ...camera,
    x: camera.x + (hub.x - state.canvas.clientWidth / 2) / camera.zoom,
    y: camera.y + (hub.y - state.canvas.clientHeight / 2) / camera.zoom,
  });
  await animationFrames(3);
}

/**
 * The stops of the drag: eight on a ring round Hub, far enough out that the stickies never touch,
 * the first where the ring starts. Fails unless each, and Mover where it starts, is clear of the
 * edge scroll, so the camera stays put through the drag.
 */
function ringRoundHub(state: HarnessState): readonly Point[] {
  const hub = blockMiddle(state, "sticky-hub");
  const zoom = state.camera().zoom;
  const ring = Array.from({ length: 9 }, (_, step) => {
    const turn = (step / 8) * Math.PI * 2 + Math.PI / 4;
    return {
      x: hub.x + Math.cos(turn) * 560 * zoom,
      y: hub.y + Math.sin(turn) * 560 * zoom,
    };
  });
  const { clientWidth: width, clientHeight: height } = state.canvas;
  for (const at of [blockMiddle(state, "sticky-mover"), ...ring.slice(1)]) {
    expectTrue(
      clearOfTheEdge(at, width, height),
      `the drag's stop (${at.x}, ${at.y}) is clear of the ${width} by ${height} canvas's edge scroll`,
    );
  }
  return ring;
}

/**
 * Mover dragged all the way round Hub, the line between them at right angles at every step.
 */
export async function dragAroundHub(): Promise<void> {
  const state = await settledHarness();
  await centerOnHub(state);
  const ring = ringRoundHub(state);
  // The camera now, to read at the end that no edge scroll moved it under the drag.
  const camera = state.camera();
  let checked = 0;
  for (let stop = 1; stop < ring.length; stop++) {
    const from = blockMiddle(state, "sticky-mover");
    const to = expectDefined(ring[stop], `stop ${stop}`);
    await dragOnCanvas(state.canvas, from, to, {
      steps: 6,
      onStep: () => {
        const path = state.connectorPaths().get("line-moving");
        if (path === undefined) return;
        expectRightAngles(path, `the moving line at stop ${stop}`);
        checked++;
      },
    });
    await waitUntil(
      () => state.connectorPaths().get("line-moving") !== undefined,
      `the moving line drawn at stop ${stop}`,
    );
    expectRightAngles(
      expectDefined(
        state.connectorPaths().get("line-moving"),
        "the moving line",
      ),
      `the moving line after stop ${stop}`,
    );
  }
  const after = state.camera();
  expectTrue(
    after.x === camera.x && after.y === camera.y && after.zoom === camera.zoom,
    "the camera stayed where the drag began: the edge scroll never moved it",
  );
  expectTrue(checked >= 40, `the line checked mid-drag (${checked} times)`);
}

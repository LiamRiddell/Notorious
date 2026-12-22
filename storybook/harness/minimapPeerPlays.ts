/// <reference lib="dom" />
/**
 * @module
 * Collaborators' views on the minimap (#152, ADR-0150), on the board with its chrome: a person's
 * view and an agent's are outlined on the map in their colors, under the person's own ring; a
 * click on the person's view glides the camera to the middle of what they see; when they leave,
 * their outline goes.
 */
import { pageSceneTheme, peerColor } from "@notorious/canvas";
import { MAP_SIZE } from "../../packages/app/src/boardMinimap.tsx";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import type { PresenceEntry } from "../../packages/app/src/types.ts";
import { expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { showTheMinimap } from "./minimapPlays.ts";

/**
 * The map's canvas.
 */
function mapCanvas(): HTMLCanvasElement {
  const canvas = document.querySelector<HTMLCanvasElement>(
    "[data-board-minimap] canvas",
  );
  if (canvas === null) throw new StoryCheckError("no minimap canvas");
  return canvas;
}

/**
 * The person's own ring on the map, in CSS pixels, once the map has drawn it.
 */
async function shownRing(): Promise<
  { x: number; y: number; w: number; h: number }
> {
  await waitUntil(
    () =>
      mapCanvas().dataset["drawing"] === "false" &&
      (mapCanvas().dataset["view"] ?? "") !== "",
    "the minimap drawn",
  );
  const [x = 0, y = 0, w = 0, h = 0] = (mapCanvas().dataset["view"] ?? "")
    .split(" ").map(Number);
  return { x, y, w, h };
}

/**
 * Sends a pointer event of `type` at a point of the map's canvas, in CSS pixels.
 */
function pointerOnMap(
  type: string,
  at: { x: number; y: number },
  buttons: number,
): void {
  const frame = document.querySelector<HTMLElement>("[data-board-minimap]");
  if (frame === null) throw new StoryCheckError("no minimap");
  const box = mapCanvas().getBoundingClientRect();
  frame.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      button: 0,
      buttons,
      clientX: box.left + at.x,
      clientY: box.top + at.y,
    }),
  );
}

/**
 * A point of the map outside the person's own ring, where a press is a click rather than a drag
 * of the ring: in the middle of the widest gap between the ring and the map's edge.
 */
function outsideRing(ring: { x: number; y: number; w: number; h: number }): {
  x: number;
  y: number;
} {
  const middle = { x: ring.x + ring.w / 2, y: ring.y + ring.h / 2 };
  const right = MAP_SIZE.width - ring.x - ring.w;
  const below = MAP_SIZE.height - ring.y - ring.h;
  const gaps = [
    { gap: ring.x, point: { x: ring.x / 2, y: middle.y } },
    { gap: right, point: { x: MAP_SIZE.width - right / 2, y: middle.y } },
    { gap: ring.y, point: { x: middle.x, y: ring.y / 2 } },
    { gap: below, point: { x: middle.x, y: MAP_SIZE.height - below / 2 } },
  ];
  const widest = gaps.reduce((best, next) => next.gap > best.gap ? next : best);
  if (widest.gap < 6) {
    throw new StoryCheckError(
      `no room beside the ring ${JSON.stringify(ring)}`,
    );
  }
  return widest.point;
}

/**
 * Checks one of the map's pixels at `points` of its canvas, in CSS pixels, is near `color`.
 */
function expectPixel(
  points: readonly { x: number; y: number }[],
  color: number,
): void {
  const canvas = mapCanvas();
  const ratio = canvas.width / Math.max(1, canvas.clientWidth);
  const context = canvas.getContext("2d");
  if (context === null) throw new StoryCheckError("no 2D context on the map");
  const wanted = [(color >> 16) & 255, (color >> 8) & 255, color & 255];
  const found = points.map((at) => {
    const data = context.getImageData(
      Math.floor(at.x * ratio),
      Math.floor(at.y * ratio),
      1,
      1,
    )
      .data;
    return [data[0] ?? 0, data[1] ?? 0, data[2] ?? 0, data[3] ?? 0];
  });
  const near = found.some((pixel) =>
    (pixel[3] ?? 0) > 200 &&
    wanted.every((value, index) => Math.abs((pixel[index] ?? 0) - value) < 48)
  );
  expectTrue(
    near,
    `an outline pixel of ${JSON.stringify(found)} in the color ${wanted}`,
  );
}

/**
 * Waits for the camera to stop moving.
 */
async function cameraSettled(): Promise<void> {
  let last = "";
  for (let frame = 0, still = 0; frame < 180 && still < 4; frame++) {
    await animationFrames(1);
    const now = JSON.stringify(useBoardStore.getState().camera);
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/**
 * Shows the minimap, which a narrow test window hides on its own (#133).
 */
async function showMinimap(): Promise<void> {
  await showTheMinimap();
}

type Camera = NonNullable<ReturnType<typeof useBoardStore.getState>["camera"]>;
type MapRect = { x: number; y: number; w: number; h: number };

/**
 * Zooms in three times, so the person's ring is a part of the map and leaves room beside it, and
 * reads the camera, the ring and the map's scale: the ring's width on the map over the view's on
 * the board.
 */
async function zoomedIn(
  state: Awaited<ReturnType<typeof settledHarness>>,
): Promise<{ camera: Camera; ring: MapRect; scale: number }> {
  const opened = useBoardStore.getState().camera;
  if (opened === null) throw new StoryCheckError("no camera");
  state.setCamera({ ...opened, zoom: opened.zoom * 3 });
  await cameraSettled();
  const ring = await shownRing();
  const camera = useBoardStore.getState().camera;
  if (camera === null) throw new StoryCheckError("no camera");
  const scale = ring.w / (state.canvas.clientWidth / camera.zoom);
  return { camera, ring, scale };
}

/**
 * Ayo, who looks at a part of the board beside the person's ring on the map, 24 by 16 map pixels,
 * with the point clicked a quarter of the way in so its middle is elsewhere; and an agent, whose
 * view starts where the person's does.
 */
function peersBeside(camera: Camera, ring: MapRect, scale: number) {
  // The clicked point sits in the widest gap beside the ring, a quarter of the way into the view.
  const corner = outsideRing(ring);
  const size = { w: 24 / scale, h: 16 / scale };
  const view = {
    x: camera.x + (corner.x - ring.x) / scale - size.w / 4,
    y: camera.y + (corner.y - ring.y) / scale - size.h / 4,
    ...size,
  };
  const ayo: PresenceEntry = {
    session: "peer-ayo",
    name: "Ayo",
    kind: "person",
    cursor: null,
    selection: [],
    view,
  };
  // The agent's view is outlined too, dashed, where the person's own ring starts.
  const agent: PresenceEntry = {
    session: "agent-research",
    name: "Research agent",
    kind: "agent",
    cursor: null,
    selection: [],
    view: { ...view, x: camera.x, y: camera.y },
  };
  return { corner, view, ayo, agent };
}

/**
 * Where centering on the middle of `view` takes the camera, by the command itself, with the
 * camera put back at `camera` afterwards.
 */
async function centeredOn(
  state: Awaited<ReturnType<typeof settledHarness>>,
  view: MapRect,
  camera: Camera,
): Promise<Camera> {
  state.run("app.view.center_on", {
    x: view.x + view.w / 2,
    y: view.y + view.h / 2,
  });
  await cameraSettled();
  const expected = useBoardStore.getState().camera;
  if (expected === null) throw new StoryCheckError("no camera");
  state.setCamera(camera);
  await cameraSettled();
  return expected;
}

/**
 * Checks Ayo's outline is drawn in Ayo's color on the edges of the view, around the point
 * `corner`, that are on the map.
 */
function expectAyoOutlined(corner: { x: number; y: number }): void {
  const style = getComputedStyle(document.documentElement);
  const theme = pageSceneTheme((token) => style.getPropertyValue(token));
  const edges = [
    { x: corner.x - 6 + 0.75, y: corner.y + 2 },
    { x: corner.x + 18 - 0.75, y: corner.y + 2 },
    { x: corner.x + 2, y: corner.y - 4 + 0.75 },
    { x: corner.x + 2, y: corner.y + 12 - 0.75 },
  ].filter((at) => at.x >= 0 && at.y >= 0 && at.x < MAP_SIZE.width && at.y < MAP_SIZE.height);
  expectTrue(edges.length > 0, "an edge of Ayo's view on the map");
  expectPixel(edges, peerColor(theme, "peer-ayo"));
}

/**
 * A person's and an agent's views outlined on the map, the person's in their color; a click on
 * it glides the camera to its middle; leaving takes the outline away.
 */
export async function minimapShowsPeerViews(): Promise<void> {
  const state = await settledHarness();
  await showMinimap();
  const { camera, ring, scale } = await zoomedIn(state);
  const { corner, view, ayo, agent } = peersBeside(camera, ring, scale);
  const expected = await centeredOn(state, view, camera);
  useBoardStore.getState().setPeers([ayo, agent]);
  await waitUntil(
    () => mapCanvas().dataset["peers"] === "peer-ayo agent-research",
    "both views on the map",
  );
  expectAyoOutlined(corner);
  // A click on Ayo's view glides the camera to the middle of what Ayo sees.
  pointerOnMap("pointerdown", corner, 1);
  pointerOnMap("pointerup", corner, 0);
  await cameraSettled();
  const after = useBoardStore.getState().camera;
  if (after === null) throw new StoryCheckError("no camera");
  expectNear(
    after.x,
    expected.x,
    1,
    "centered across on the middle of Ayo's view",
  );
  expectNear(
    after.y,
    expected.y,
    1,
    "centered down on the middle of Ayo's view",
  );
  expectTrue(Math.abs(after.x - camera.x) > 1, "the view moved");
  // When Ayo leaves, the outline goes with them.
  useBoardStore.getState().setPeers([agent]);
  await waitUntil(
    () => mapCanvas().dataset["peers"] === "agent-research",
    "Ayo's view gone",
  );
  useBoardStore.getState().setPeers([]);
  await waitUntil(() => mapCanvas().dataset["peers"] === "", "no views");
}

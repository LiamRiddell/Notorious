/// <reference lib="dom" />
/**
 * @module
 * A selected link card's selection line and handles sit on the card's edge (link-card.md section 8,
 * issue #1880), measured at 25%, 34%, 36%, 100% and 400%: the camera is put on the card at each
 * zoom, and the distance, in screen pixels, from the card's stored box to the selection line, to
 * each corner handle and, where the kit's card is drawn, to the card's own edge is read. Each is
 * held to one pixel. The table is published as `globalThis.notoriousLinkSelectionTable`, for the
 * issue and the parity notes.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import type { HarnessState } from "./harnessState.ts";

/**
 * The zooms measured: a middle drawing, either side of the swap at 35%, a close card and a
 * magnified one.
 */
export const SELECTION_ZOOMS: readonly number[] = Object.freeze([0.25, 0.34, 0.36, 1, 4]);

/**
 * The most a line, a handle or an edge may be from the card's box, in screen pixels.
 */
const WITHIN = 1;

/**
 * One zoom's reading, in screen pixels.
 */
interface Reading {
  readonly zoom: number;
  readonly drawnBy: "scene" | "kit card";
  readonly line: number;
  readonly handles: number;
  readonly count: number;
  readonly edge: number | null;
}

/**
 * The card's reading at `zoom`, the camera put on its middle first.
 */
async function readingAt(
  state: HarnessState,
  id: string,
  zoom: number,
): Promise<Reading> {
  const block = expectDefined(state.block(id), "the card");
  const canvas = state.canvas.getBoundingClientRect();
  // The card's middle at the middle of the view.
  state.setCamera({
    x: block.x + block.w / 2 - canvas.width / (2 * zoom),
    y: block.y + block.h / 2 - canvas.height / (2 * zoom),
    zoom,
  });
  await waitUntil(() => (state.overlay()?.handles.length ?? 0) > 0, `handles at ${zoom}`);
  await animationFrames(4);
  const frame = expectDefined(state.overlay() ?? undefined, "the selection");
  const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([across, down]) => ({
    x: (block.x + (across ?? 0) * block.w) * zoom,
    y: (block.y + (down ?? 0) * block.h) * zoom,
  }));
  const outline = expectDefined(frame.outlines[0], "the selection line");
  const line = Math.max(
    Math.abs(outline.x - block.x),
    Math.abs(outline.y - block.y),
    Math.abs(outline.x + outline.w - (block.x + block.w)),
    Math.abs(outline.y + outline.h - (block.y + block.h)),
  ) * zoom;
  // Each handle's distance to the nearest corner, the worst of them.
  const handles = Math.max(
    ...frame.handles.map((handle) =>
      Math.min(
        ...corners.map((corner) =>
          Math.hypot(handle.x * zoom - corner.x, handle.y * zoom - corner.y)
        ),
      )
    ),
  );
  const box = document.querySelector<HTMLElement>(`[data-block="${CSS.escape(id)}"]`)
    ?.getBoundingClientRect();
  const camera = state.camera();
  const edge = box === undefined || !state.kitCardsDrawn() ? null : Math.max(
    Math.abs(box.left - canvas.left - (block.x - camera.x) * zoom),
    Math.abs(box.top - canvas.top - (block.y - camera.y) * zoom),
    Math.abs(box.width - block.w * zoom),
    Math.abs(box.height - block.h * zoom),
  );
  const drawnBy = edge === null ? "scene" : "kit card";
  return { zoom, drawnBy, line, handles, count: frame.handles.length, edge };
}

/**
 * The card `id` selected, the camera put on it at each zoom, and each reading held to a pixel.
 */
export async function selectionSitsOnTheCard(id: string): Promise<void> {
  const state = await settledHarness();
  state.select([id]);
  const readings: Reading[] = [];
  for (const zoom of SELECTION_ZOOMS) readings.push(await readingAt(state, id, zoom));
  Reflect.set(globalThis, "notoriousLinkSelectionTable", readings);
  for (const reading of readings) {
    const at = `at ${reading.zoom * 100}%`;
    expectTrue(reading.line <= WITHIN, `the selection line sits on the edge ${at}`);
    expectTrue(reading.handles <= WITHIN, `each handle sits on a corner ${at}`);
    expectTrue(reading.count === 4, `four corner handles ${at} (${reading.count})`);
    expectTrue(reading.edge === null || reading.edge <= WITHIN, `the kit card's edge ${at}`);
  }
}

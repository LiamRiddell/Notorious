/// <reference lib="dom" />
/**
 * @module
 * The play of the story where an edit's zoom to read starts with the block half under the tool
 * rail (#1577): far out, a double click on the part of the flowchart clear of the rail opens its
 * editor, and the camera zooms in with the whole editor inside the canvas and clear of the rail.
 */
import { expectDefined, expectTrue } from "./assertions.ts";
import { settledHarness } from "./boardPlays.ts";
import { editorOf, editorOpen, pressOn, waitUntil } from "./editSteps.ts";
import { animationFrames, doubleClickOnCanvas, waitForSteadyCamera } from "./gestures.ts";

/**
 * The diagram the play edits: the flowchart.
 */
const EDITED = "diagram-flow";

/**
 * Where the tool rail's right edge is, in the canvas's pixels.
 */
function railRight(canvas: HTMLElement): number {
  const rail = expectDefined(
    document.querySelector<HTMLElement>("[data-tool-rail]") ?? undefined,
    "the tool rail",
  );
  return rail.getBoundingClientRect().right - canvas.getBoundingClientRect().left;
}

/**
 * Far out, the flowchart's middle at the rail's right edge: the edit zooms in to read its source
 * and keeps the whole editor clear of the rail.
 */
export async function editedAtTheRail(): Promise<void> {
  const state = await settledHarness();
  const box = expectDefined(state.block(EDITED), "the flowchart");
  const edge = railRight(state.canvas);
  const zoom = 0.2;
  state.setCamera({
    x: box.x + box.w / 2 - edge / zoom,
    y: box.y + box.h / 2 - state.canvas.clientHeight / zoom / 2,
    zoom,
  });
  await waitForSteadyCamera(() => state.camera());
  const before = expectDefined(state.blockBounds(EDITED), "the flowchart drawn");
  expectTrue(before.x < edge, "the flowchart starts under the rail");
  // The press lands on the part of the flowchart the rail leaves showing.
  const at = { x: before.x + before.w * 0.8, y: before.y + before.h / 2 };
  await doubleClickOnCanvas(state.canvas, at);
  const view = await editorOf(EDITED);
  // The zoom begins once the editor is placed, so the play waits for it to start, then to land.
  await waitUntil(() => state.camera().zoom >= 1, "zoomed in to read the source");
  await waitForSteadyCamera(() => state.camera());
  const after = expectDefined(state.blockBounds(EDITED), "the flowchart drawn");
  expectTrue(after.x >= edge, `the editor starts at ${after.x}, clear of the rail at ${edge}`);
  expectTrue(after.y >= 0, "the editor's top on the canvas");
  expectTrue(
    after.x + after.w <= state.canvas.clientWidth,
    "the editor's right edge on the canvas",
  );
  expectTrue(after.y + after.h <= state.canvas.clientHeight, "the editor's foot on the canvas");
  await pressOn(view, "Escape");
  // The picture is taken once the view has come to rest after the edit.
  await waitUntil(() => !editorOpen(EDITED), "the edit ended");
  await waitForSteadyCamera(() => state.camera());
  await animationFrames(3);
}

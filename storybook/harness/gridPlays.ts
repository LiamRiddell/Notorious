/// <reference lib="dom" />
/**
 * @module
 * The grid's plays (#149, #183), on the chrome story (chromeStory.tsx): the board drawn with
 * dots, lines or no grid, each as the story's `grid` asks; at a zoom, with the level that zoom
 * draws as the finest; zooming from 400% to 1% with a grid always drawn; and G switching the
 * line grid off and back on in lines, the style it had.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectTrue } from "./assertions.ts";
import { canvasRegion, chromeReady } from "./chromePlays.ts";
import { waitUntil } from "./editSteps.ts";
import { pressKey } from "./gestures.ts";

/**
 * The CSS background image the board is drawn on.
 */
function gridImage(): string {
  return getComputedStyle(canvasRegion()).backgroundImage;
}

/**
 * The board drawn with the grid the story names: dots as radial gradients, lines as pairs of
 * linear gradients, none as no image.
 */
export async function gridDrawn(): Promise<void> {
  await chromeReady();
  const style = canvasRegion().dataset["gridStyle"] ?? "";
  await waitUntil(() => {
    const image = gridImage();
    if (style === "dots") return image.startsWith("radial-gradient(");
    if (style === "lines") {
      return (image.match(/linear-gradient\(/g) ?? []).length >= 2;
    }
    return image === "none";
  }, `the ${style} grid drawn`);
}

/**
 * The line grid, G hiding it and G showing it again in lines.
 */
export async function gridSwitchedByKey(): Promise<void> {
  await chromeReady();
  expectEqual(
    canvasRegion().dataset["gridStyle"],
    "lines",
    "the story opens on lines",
  );
  await pressKey("g");
  await waitUntil(
    () => canvasRegion().dataset["grid"] === "hidden",
    "the grid hidden by G",
  );
  await waitUntil(() => gridImage() === "none", "no grid drawn");
  await pressKey("g");
  await waitUntil(
    () => canvasRegion().dataset["gridStyle"] === "lines",
    "G back to lines",
  );
  await waitUntil(
    () => gridImage().includes("linear-gradient("),
    "the lines drawn again",
  );
  expectTrue(useBoardStore.getState().gridVisible, "the grid shows");
}

/**
 * Glides the board to `zoom` through its view command and waits until it is there.
 */
async function zoomTo(zoom: number): Promise<void> {
  useBoardStore.getState().runner?.run({
    command: "app.view.zoom_to",
    input: { zoom },
  });
  await waitUntil(
    () =>
      Math.abs((useBoardStore.getState().camera?.zoom ?? 0) - zoom) <
        zoom * 0.002,
    `the view at ${zoom * 100}%`,
  );
}

/**
 * The spacing on screen of the finest level drawn, in pixels: the last layer's cell.
 */
function finestSpacing(): number {
  const sizes = getComputedStyle(canvasRegion()).backgroundSize.split(",");
  return Number.parseFloat(sizes.at(-1)?.trim() ?? "");
}

/**
 * A play that zooms the board to `zoom` and checks the finest level drawn is `step` board units
 * apart (#183).
 */
export function gridAtZoom(zoom: number, step: number): () => Promise<void> {
  return async () => {
    await gridDrawn();
    await zoomTo(zoom);
    await waitUntil(
      () => Math.abs(finestSpacing() - step * zoom) < 0.01,
      `the ${step} unit level as the finest at ${zoom * 100}%`,
    );
  };
}

/**
 * Zooming from 400% down to 1%: at each stop a grid is drawn, and its finest level is the one
 * the levels name, so the grid never vanishes on the way (#183).
 */
export async function gridFollowsZoom(): Promise<void> {
  await gridDrawn();
  const stops: [number, number][] = [
    [4, 20],
    [1, 20],
    [0.33, 100],
    [0.25, 100],
    [0.1, 500],
    [
      0.05,
      500,
    ],
    [0.01, 2_500],
  ];
  for (const [zoom, step] of stops) {
    await zoomTo(zoom);
    await waitUntil(() => gridImage() !== "none", `a grid at ${zoom * 100}%`);
    await waitUntil(
      () => Math.abs(finestSpacing() - step * zoom) < 0.01,
      `the ${step} unit level at ${zoom * 100}%`,
    );
  }
}

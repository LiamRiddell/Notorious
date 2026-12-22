/// <reference lib="dom" />
/**
 * @module
 * The docked panels' one shell on a board with its chrome (design specification §4.7.8, #1711):
 * Frames, Layers and Comments open in turn at the same top, bottom and end edge; switching from
 * Frames to Layers cross fades and never leaves a frame with no panel; Escape closes the panel and
 * the keyboard is back on its opener; and the zoom card stays where it was with any panel open.
 */
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectNear, expectTrue, StoryCheckError } from "./assertions.ts";
import { expectFocusKept } from "./focusKept.ts";
import { settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import { animationFrames } from "./gestures.ts";
import { expectNoPressOnEmptyChrome } from "./pressSweep.ts";

/**
 * The shown docked panel's root, waited for.
 */
async function shownPanel(name: string): Promise<HTMLElement> {
  await waitUntil(() => document.querySelector(`[data-${name}]`) !== null, name);
  const panel = document.querySelector<HTMLElement>(`[data-${name}]`);
  if (panel === null) throw new StoryCheckError(`no ${name}`);
  // The slide in ends before it is measured.
  await Promise.all(panel.getAnimations({ subtree: true }).map((motion) => motion.finished));
  return panel;
}

/**
 * The zoom card's place.
 */
function zoomPlace(): DOMRect {
  const zoom = document.querySelector("[data-board-zoom]");
  if (zoom === null) throw new StoryCheckError("no zoom card");
  return zoom.getBoundingClientRect();
}

/**
 * With the Frames panel docked the sweep finds no press taken by an island's empty box (#1789).
 */
export async function pressesReachTheBoardWithAPanel(): Promise<void> {
  await settledHarness();
  useBoardStore.getState().setFramesOpen(true);
  await shownPanel("frames-panel");
  await animationFrames(3);
  expectNoPressOnEmptyChrome();
}

/**
 * Opens each docked panel in turn and finds them at one top, bottom and end, the zoom card unmoved.
 */
export async function panelsShareOnePlace(): Promise<void> {
  await settledHarness();
  const zoom = zoomPlace();
  const open = [
    { name: "frames-panel", show: () => useBoardStore.getState().setFramesOpen(true), width: 280 },
    { name: "layers-panel", show: () => useBoardStore.getState().setLayersOpen(true), width: 280 },
    {
      name: "comments-panel",
      show: () => useBoardStore.getState().setCommentsPanelOpen(true),
      width: 360,
    },
  ];
  // Each panel in turn: its width group, its edges kept, and the zoom card where it was.
  const edges: { top: number; bottom: number; right: number }[] = [];
  for (const panel of open) {
    panel.show();
    const shown = (await shownPanel(panel.name)).getBoundingClientRect();
    expectNear(shown.width, panel.width, 1, `${panel.name} width`);
    edges.push({ top: shown.top, bottom: shown.bottom, right: shown.right });
    const now = zoomPlace();
    expectNear(now.top, zoom.top, 0.5, `the zoom card stays with ${panel.name}`);
    expectTrue(shown.bottom <= now.top - 7.5, `${panel.name} ends over the zoom card`);
  }
  // Then every panel's edges against the first's.
  for (const edge of edges.slice(1)) {
    expectNear(edge.top, edges[0]?.top ?? 0, 0.5, "one top");
    expectNear(edge.bottom, edges[0]?.bottom ?? 0, 0.5, "one bottom");
    expectNear(edge.right, edges[0]?.right ?? 0, 0.5, "one end");
  }
}

/**
 * Frames then Layers: a panel shows in every frame of the switch, and Layers cross fades in.
 */
export async function framesToLayersCrossFades(): Promise<void> {
  await settledHarness();
  useBoardStore.getState().setFramesOpen(true);
  await shownPanel("frames-panel");
  useBoardStore.getState().setLayersOpen(true);
  for (let frame = 0; frame < 6; frame += 1) {
    expectTrue(document.querySelector("[data-docked-panel]") !== null, `a panel in frame ${frame}`);
    await animationFrames(1);
  }
  const layers = await shownPanel("layers-panel");
  expectEqual(layers.dataset["enter"], "swap", "Layers takes Frames' place by a cross fade");
}

/**
 * Closes every docked panel and waits until none is on the page. The board's store outlives a
 * story, so the story before may have left a panel open, and a panel that is open already takes
 * the keyboard only as it opened, never again (#2636): the story's own opening would then do
 * nothing and the keyboard, put on the opener by the play, would never go in.
 */
async function closePanels(): Promise<void> {
  useBoardStore.getState().setFramesOpen(false);
  useBoardStore.getState().setLayersOpen(false);
  await waitUntil(() => document.querySelector("[data-docked-panel]") === null, "no panel open");
}

/**
 * Escape in a panel closes it and gives the keyboard back to what had it.
 */
export async function escapeReturnsToOpener(): Promise<void> {
  await settledHarness();
  await closePanels();
  const opener = document.querySelector<HTMLElement>("[data-board-zoom] button");
  if (opener === null) throw new StoryCheckError("no zoom card button");
  opener.focus();
  useBoardStore.getState().setLayersOpen(true);
  const panel = await shownPanel("layers-panel");
  expectTrue(panel.contains(document.activeElement), "the keyboard goes into the panel");
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
  );
  await waitUntil(() => document.querySelector("[data-layers-panel]") === null, "closed");
  expectFocusKept(opener, "the layers panel", document.querySelector("[data-region]"));
  expectEqual(document.activeElement, opener, "the keyboard is back on the opener");
  expectTrue(!useBoardStore.getState().layersOpen, "the store says closed");
}

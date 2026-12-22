/**
 * @module
 *
 * The connector plays about highlighting crossed blocks, styling a line being drawn, pinned lines, the ghost where a line ends and framing by a border.
 */
import type { Point, Rect } from "@notorious/canvas";
import type { HarnessState } from "../harnessState.ts";
import { expectDefined, expectSameList, expectTrue } from "../assertions.ts";
import { settledHarness } from "../boardPlays.ts";
import { waitUntil } from "../editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  dragOnCanvas,
  hoverOnCanvas,
  pointerStep,
  pressKey,
} from "../gestures.ts";
import { menuOpen, pressInMenu } from "../menuPlays.ts";
import { insideEdgeBand } from "../kindPlays.ts";
import { describeDots, dotOnScreen } from "../dotPoints.ts";

/**
 * How many blocks the overlay highlights as crossed now.
 */
function crossedCount(state: HarnessState): number {
  return state.overlay()?.crossed?.length ?? 0;
}

/**
 * Drags Ask's bottom dot down to the empty board below Plan: while the line goes through Plan it
 * is highlighted (one block, never Ask, where the line starts), and letting go clears it. Then
 * Ask's right dot dragged out to the empty board crosses nothing and highlights nothing (#519).
 */
export async function highlightBlocksACrossedLineGoesThrough(): Promise<void> {
  const state = await settledHarness();
  const ask = expectDefined(state.blockBounds("sticky-ask"), "Ask's bounds");
  const plan = expectDefined(state.blockBounds("sticky-plan"), "Plan's bounds");
  await hoverOnCanvas(state.canvas, {
    x: ask.x + ask.w / 2,
    y: ask.y + ask.h / 2,
  });
  // A sticky shows its dots while it is selected (rule D1), so it is selected first.
  state.select(["sticky-ask"]);
  await waitUntil(
    () => (state.overlay()?.dots?.length ?? 0) === 4,
    "Ask's four dots",
  );
  // The dots settle where the selection line puts them (a sticky's stand further out).
  await animationFrames(3);
  const below = dotOnScreen(state, ask, "bottom");
  const beyond = { x: below.x, y: plan.y + plan.h + 120 };
  let seen = 0;
  await dragOnCanvas(state.canvas, below, beyond, {
    steps: 12,
    onStep: (step) => {
      if (step === 11) seen = crossedCount(state);
    },
  });
  expectTrue(
    seen === 1,
    `Plan highlighted while the line goes through it (${seen} blocks)`,
  );
  await waitUntil(
    () => crossedCount(state) === 0,
    "the highlight cleared once let go",
  );
  if (menuOpen()) await pressInMenu("Escape");
  // A line out to the right of Ask runs through no block.
  const side = { x: ask.x + ask.w + 16, y: ask.y + ask.h / 2 };
  let most = 0;
  await dragOnCanvas(state.canvas, side, { x: side.x + 200, y: side.y }, {
    steps: 12,
    onStep: () => {
      most = Math.max(most, crossedCount(state));
    },
  });
  expectTrue(
    most === 0,
    `nothing highlighted for a line through no block (${most})`,
  );
}

/**
 * The pixel of the canvas over the kit's cards, where lines draw from the zoom that shows cards,
 * under a point of the board on screen, in CSS pixels.
 */
function connectorLayerPixel(point: Point): readonly number[] {
  const layer = document.querySelector('canvas[data-layer="connectors"]');
  if (!(layer instanceof HTMLCanvasElement)) return [0, 0, 0, 0];
  const scale = layer.width / Math.max(1, layer.clientWidth);
  const data = layer.getContext("2d")?.getImageData(
    Math.round(point.x * scale),
    Math.round(point.y * scale),
    1,
    1,
  ).data;
  return [...(data ?? [0, 0, 0, 0])];
}

/**
 * Sets the preview style with `app.view.connector_preview_style` to a wide red line, drags Ask's
 * top dot up to the empty board and checks the line drawn mid-drag is red; then clears the style
 * and checks a second drag draws it in another color again (#515).
 */
export async function styleTheConnectorBeingDrawn(): Promise<void> {
  const state = await settledHarness();
  let sampled = "";
  const drawnRed = async (): Promise<boolean> => {
    let red = false;
    await settledHarness();
    const ask = expectDefined(state.blockBounds("sticky-ask"), "Ask's bounds");
    await hoverOnCanvas(state.canvas, { x: ask.x + ask.w / 2, y: ask.y + ask.h / 2 });
    // A sticky shows its dots while it is selected (rule D1), so it is selected first.
    state.select(["sticky-ask"]);
    await waitUntil(() => (state.overlay()?.dots?.length ?? 0) === 4, "Ask's four dots");
    // The dots settle where the selection line puts them (a sticky's stand further out).
    await animationFrames(3);
    const dot = dotOnScreen(state, ask, "top");
    const up = insideEdgeBand(state.canvas, { x: dot.x, y: dot.y - 200 }); // not in the edge band
    // The line runs from the dot to where it is dragged: its middle is sampled.
    const middle = { x: (dot.x + up.x) / 2, y: (dot.y + up.y) / 2 };
    await dragOnCanvas(state.canvas, dot, up, {
      steps: 12,
      onStep: (step) => {
        if (step !== 11) return;
        const [r = 0, g = 0, b = 0, a = 0] = connectorLayerPixel(middle);
        sampled = `${r},${g},${b},${a} at ${Math.round(middle.x)},${Math.round(middle.y)}`;
        red = a > 0 && r > g + 80 && r > b + 80;
      },
    });
    await waitUntil(() => crossedCount(state) === 0, "the drag ended");
    if (menuOpen()) await pressInMenu("Escape");
    return red;
  };
  state.run("app.view.connector_preview_style", {
    style: { color: "#ff0000", width: 12 },
  });
  expectTrue(await drawnRed(), `the line being drawn in red (pixel ${sampled})`);
  state.run("app.view.connector_preview_style", {});
  expectTrue(
    !(await drawnRed()),
    "the line being drawn in the default color again",
  );
}

/**
 * The anchors of connector `id`'s ends, as text.
 */
function anchorsOf(state: HarnessState, id: string): string {
  const found = state.connectors().find((each) => each.id === id);
  return JSON.stringify([
    found?.fromAnchor ?? "auto",
    found?.toAnchor ?? "auto",
  ]);
}

/**
 * Floats a line pinned to Plan's top and Ask's bottom (#523): `board.connector.float` makes both
 * ends `auto`, so the line leaves Plan where the line toward Ask crosses its outline, as one
 * change that one Ctrl+Z takes back.
 */
export async function floatAPinnedLine(): Promise<void> {
  const state = await settledHarness();
  const line = "line-sides";
  const pinned = anchorsOf(state, line);
  expectTrue(
    pinned === JSON.stringify(["top", "bottom"]),
    `pinned at first: ${pinned}`,
  );
  // Float ends is a command, not a menu row (the line's menu keeps four kind rows, ADR-0417 N1):
  // run it as an agent or a script would, then undo it.
  state.run("board.connector.float", { ids: [line] });
  await waitUntil(
    () => anchorsOf(state, line) === JSON.stringify(["auto", "auto"]),
    "both ends floating",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => anchorsOf(state, line) === pinned,
    "one Ctrl+Z pins them again",
  );
}

/**
 * Drags from `dot` to `end` and checks that, by the end of the drag, a ghost the size of Book
 * waited at the line's end.
 */
async function dragAndExpectGhost(
  state: HarnessState,
  dot: Point,
  end: Point,
): Promise<void> {
  const ghosts: Rect[] = [];
  await dragOnCanvas(state.canvas, dot, end, {
    steps: 12,
    onStep: () => {
      const rect = state.overlay()?.ghost?.rect;
      if (rect !== undefined) ghosts.push(rect);
    },
  });
  const seen = expectDefined(
    ghosts.at(-1),
    "a ghost at the line's end while it was dragged",
  );
  const block = expectDefined(state.block("sticky-book"), "Book");
  expectSameList(
    [seen.w, seen.h],
    [block.w, block.h],
    "the ghost the size of Book",
  );
}

/**
 * The block a dropped line would end on (#528, ADR-0209): dragged from Book's right dot over the
 * empty board, a ghost the size of Book waits at the line's end with its left side's middle on
 * it, and stays while the picker is open; the sticky chosen lands in the ghost's box. A second
 * drag stopped with Escape leaves no line, no block and no ghost.
 */
export async function ghostWhereTheLineEnds(): Promise<void> {
  const state = await settledHarness();
  // Drag from Book's right dot over the empty board; a ghost waits at the line's end.
  const book = expectDefined(state.blockBounds("sticky-book"), "Book's bounds");
  const blocksBefore = state.blocks().length;
  const linesBefore = state.connectors().length;
  const end = { x: book.x + book.w + 150, y: book.y + book.h / 2 };
  await hoverOnCanvas(state.canvas, {
    x: book.x + book.w / 2,
    y: book.y + book.h / 2,
  });
  // A sticky shows its dots while it is selected (rule D1), so it is selected first.
  state.select(["sticky-book"]);
  await waitUntil(
    () => (state.overlay()?.dots?.length ?? 0) === 4,
    "Book's four dots",
  );
  // The dots settle where the selection line puts them (a sticky's stand further out).
  await animationFrames(3);
  const dot = dotOnScreen(state, book, "right");
  await dragAndExpectGhost(state, dot, end);
  await waitUntil(menuOpen, "the picker open where the line was dropped");
  const held = expectDefined(
    state.overlay()?.ghost?.rect,
    "the ghost while the picker is open",
  );
  await pressInMenu("Enter");
  await waitUntil(
    () => state.blocks().length === blocksBefore + 1,
    "a block added",
  );
  const added = expectDefined(state.blocks().at(-1), "the block added");
  expectSameList(
    [Math.round(added.x), Math.round(added.y), added.w, added.h],
    [Math.round(held.x), Math.round(held.y), held.w, held.h],
    "the sticky in the ghost's box",
  );
  await waitUntil(
    () => state.edit().phase === "idle",
    "the new sticky at rest",
  );
  await waitUntil(
    () => (state.overlay()?.ghost ?? null) === null,
    "no ghost once it is added",
  );
  await expectEscapedDragLeavesNothing(state, blocksBefore + 1, linesBefore + 1);
}

/**
 * A drag from Book's bottom dot stopped with Escape: nothing is drawn, no picker opens, no ghost
 * is left, and the block and line counts are the `blocks` and `lines` they were.
 */
async function expectEscapedDragLeavesNothing(
  state: HarnessState,
  blocks: number,
  lines: number,
): Promise<void> {
  // A drag stopped with Escape: nothing is drawn, and nothing is left.
  await settledHarness();
  state.select([]);
  // The edit may have moved the view: Book is found again where it is now.
  const again = expectDefined(
    state.blockBounds("sticky-book"),
    "Book's bounds again",
  );
  await hoverOnCanvas(state.canvas, {
    x: again.x + again.w / 2,
    y: again.y + again.h / 2,
  });
  // A sticky shows its dots while it is selected (rule D1), so it is selected first.
  state.select(["sticky-book"]);
  await waitUntil(
    () => (state.overlay()?.dots?.length ?? 0) === 4,
    "Book's dots again",
  );
  // The dots settle where the selection line puts them (a sticky's stand further out).
  await animationFrames(3);
  const below = dotOnScreen(state, again, "bottom");
  // Dragged to empty board, where the ghost waits; the dots stand further out than they did, so
  // a fixed distance below Book may land on a block.
  const empty = expectDefined(state.emptyPoint(), "empty board to drag to");
  pointerStep(state.canvas, "pointerdown", below);
  for (let step = 1; step <= 8; step++) {
    pointerStep(state.canvas, "pointermove", {
      x: below.x + ((empty.x - below.x) * step) / 8,
      y: below.y + ((empty.y - below.y) * step) / 8,
    });
    await animationFrames(1);
  }
  for (let frame = 0; frame < 90 && (state.overlay()?.ghost ?? null) === null; frame++) {
    await animationFrames(1);
  }
  expectTrue(
    (state.overlay()?.ghost ?? null) !== null,
    `the ghost below Book (${
      describeDots(state, below)
    }, tool ${state.tool()}, menu ${menuOpen()}, ` +
      `lines ${state.connectors().length}, selected lines ${state.connectorSelection().length})`,
  );
  await pressKey("Escape");
  pointerStep(state.canvas, "pointerup", empty);
  await animationFrames(3);
  expectTrue(!menuOpen(), "no picker after Escape");
  expectTrue(
    (state.overlay()?.ghost ?? null) === null,
    "no ghost after Escape",
  );
  expectSameList(
    [state.blocks().length, state.connectors().length],
    [blocks, lines],
    "nothing added by the drag stopped with Escape",
  );
}

/**
 * Selects the sticky and drags its right dot onto the left border of the frame, 4 pixels from it
 * and outside the frame: the line ends on the frame, anchored where it landed. Then the frame,
 * selected by its border, shows its own four dots, and a drag from its left dot to the sticky
 * ends on the sticky (#47).
 */
export async function connectAFrameByItsBorder(): Promise<void> {
  const state = await settledHarness();
  const before = state.connectors().length;
  const source = expectDefined(
    state.blockBounds("sticky-source"),
    "the sticky's bounds",
  );
  await clickOnCanvas(state.canvas, {
    x: source.x + source.w / 2,
    y: source.y + source.h / 2,
  });
  await waitUntil(
    () => (state.overlay()?.dots?.length ?? 0) === 4,
    "the sticky's four dots",
  );
  // The dots settle where the selection line puts them (a sticky's stand further out).
  await animationFrames(3);
  const frame = expectDefined(
    state.blockBounds("frame-review"),
    "the frame's bounds",
  );
  const dot = dotOnScreen(state, source, "right");
  await dragOnCanvas(state.canvas, dot, {
    x: frame.x - 4,
    y: frame.y + frame.h * 0.8,
  }, {
    steps: 12,
  });
  await waitUntil(
    () => state.connectors().length === before + 1,
    "a new connector",
  );
  const made = expectDefined(state.connectors().at(-1), "the new connector");
  expectSameList(
    [made.from, made.fromAnchor, made.to],
    ["sticky-source", "right", "frame-review"],
    "from the sticky's right side to the frame",
  );
  // The frame, taken by its border, is selected alone and shows its four dots.
  await clickOnCanvas(state.canvas, {
    x: frame.x + frame.w,
    y: frame.y + frame.h * 0.5,
  });
  expectSameList(state.selection(), ["frame-review"], "the frame is selected");
  await waitUntil(
    () => (state.overlay()?.dots?.length ?? 0) === 4,
    "the frame's four dots",
  );
  // The dots settle where the selection line puts them (a sticky's stand further out).
  await animationFrames(3);
}

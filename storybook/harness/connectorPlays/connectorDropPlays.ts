/**
 * @module
 *
 * The connector plays about dropping a line, drawing with the line tool, following blocks and connecting from a dot or a block body.
 */
import type { Rect } from "@notorious/canvas";
import type { HarnessState } from "../harnessState.ts";
import { expectDefined, expectSameList, expectTrue } from "../assertions.ts";
import { settledHarness } from "../boardPlays.ts";
import { waitUntil } from "../editSteps.ts";
import { animationFrames, dragOnCanvas, hoverOnCanvas, pressKey } from "../gestures.ts";
import { menuOpen, menuPanels, openMenuLabels, pressInMenu } from "../menuPlays.ts";
import { dotOnScreen } from "../dotPoints.ts";
import { checkEnd, EDGE_PIXELS, edgeDistance, onScreen } from "./connectorEdgePlays.ts";

/**
 * Hovers Book, drags its right dot onto the empty board and lets go: the line stays drawn and the
 * picker opens with Sticky, Book's kind, first and focused; Enter adds a sticky the size of Book
 * whose left side's middle is where the line was dropped, joined from Book's right side to its
 * left, open for typing. Then a second drop, from the new sticky's bottom dot, dismissed with
 * Escape, keeps the line with a free end, selected alone, and one Ctrl+Z takes it away (#118).
 */
export async function dropALineOnTheBoard(): Promise<void> {
  const state = await settledHarness();
  const book = expectDefined(state.blockBounds("sticky-book"), "Book's bounds");
  const blocksBefore = state.blocks().length;
  const linesBefore = state.connectors().length;
  const drop = { x: book.x + book.w + 150, y: book.y + book.h / 2 };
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
  await dragOnCanvas(state.canvas, dot, drop, { steps: 12 });
  await expectPickerOpen(state, linesBefore);
  await pressInMenu("Enter");
  await waitUntil(
    () => state.blocks().length === blocksBefore + 1,
    "a block added",
  );
  const added = expectDefined(state.blocks().at(-1), "the block added");
  const book0 = expectDefined(state.block("sticky-book"), "Book");
  expectSameList(
    [added.kind, added.w, added.h, added.y + added.h / 2],
    ["sticky", book0.w, book0.h, book0.y + book0.h / 2],
    "a sticky the size of Book, level with it",
  );
  const line = expectDefined(state.connectors().at(-1), "the new connector");
  expectSameList(
    [line.from, line.fromAnchor, line.to, line.toAnchor],
    ["sticky-book", "right", added.id, "left"],
    "from Book's right side to the new sticky's left",
  );
  // The new sticky waits selected for typing (rule T7), so no edit is open.
  await waitUntil(
    () => state.edit().phase === "idle",
    "the new sticky at rest",
  );
  await dropFromNewSticky(state, added.id, linesBefore);
}

/**
 * The picker opened by dropping a line on the empty board lies inside the window, offers Book's
 * kind first, and draws nothing while it is open.
 */
async function expectPickerOpen(
  state: HarnessState,
  linesBefore: number,
): Promise<void> {
  await waitUntil(menuOpen, "the picker open where the line was dropped");
  // Dropped near the canvas's right edge, the picker still lies inside the window.
  const box = expectDefined(menuPanels()[0], "the picker")
    .getBoundingClientRect();
  expectTrue(
    box.left >= 0 && box.top >= 0 && box.right <= innerWidth &&
      box.bottom <= innerHeight,
    "the picker inside the window",
  );
  expectSameList(
    openMenuLabels(),
    ["Sticky", "Note", "Shape", "Text block"],
    "Book's kind first",
  );
  expectTrue(
    state.connectors().length === linesBefore,
    "nothing drawn while the picker is open",
  );
}

/**
 * A second drop from the new sticky's bottom dot, dismissed: the line keeps its free end, selected
 * alone, and one Ctrl+Z takes it away. The new sticky, selected alone, shows its dots.
 */
async function dropFromNewSticky(
  state: HarnessState,
  addedId: string,
  linesBefore: number,
): Promise<void> {
  // An edit may glide the view to make the text readable; a moving view closes a menu.
  await settledHarness();
  const made = expectDefined(
    state.blockBounds(addedId),
    "the new sticky's bounds",
  );
  await waitUntil(
    () => (state.overlay()?.dots?.length ?? 0) >= 4,
    "the new sticky's dots",
  );
  // The dots settle where the selection line puts them (a sticky's stand further out).
  await animationFrames(3);
  const below = dotOnScreen(state, made, "bottom");
  await dragOnCanvas(state.canvas, below, { x: below.x, y: below.y + 60 }, {
    steps: 12,
  });
  await waitUntil(menuOpen, "the picker open again");
  await pressInMenu("Escape");
  await waitUntil(
    () => state.connectors().length === linesBefore + 2,
    "the free line drawn",
  );
  const free = expectDefined(state.connectors().at(-1), "the free line");
  expectTrue(typeof free.to !== "string", "its end free");
  expectSameList(
    [...state.connectorSelection()],
    [free.id],
    "the free line selected alone",
  );
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => state.connectors().length === linesBefore + 1,
    "one undo takes it away",
  );
}

/**
 * Presses L and draws a line on the empty board: a line with both ends free, selected, and the
 * tool back to Select; then L again and a line from Plan to Book, joined to both (#73).
 */
export async function drawWithTheLineTool(): Promise<void> {
  const state = await settledHarness();
  const before = state.connectors().length;
  // First, L and a drag over the empty board draw a line with both ends free.
  await pressKey("l");
  await waitUntil(
    () => state.tool() === "connect",
    "the line tool picked by L",
  );
  await dragOnCanvas(state.canvas, { x: 1000, y: 150 }, { x: 1150, y: 200 }, {
    steps: 10,
  });
  await waitUntil(
    () => state.connectors().length === before + 1,
    "a free line drawn",
  );
  const free = expectDefined(state.connectors().at(-1), "the free line");
  expectTrue(
    typeof free.from !== "string" && typeof free.to !== "string",
    "both ends free",
  );
  expectSameList(
    [...state.connectorSelection()],
    [free.id],
    "the new line selected alone",
  );
  expectTrue(
    state.tool() === "select",
    "the tool back to Select after one line",
  );
  await pressKey("l");
  await waitUntil(
    () => state.tool() === "connect",
    "the line tool picked again",
  );
  // Second, a drag from Plan's middle to Book's middle joins the two stickies.
  const plan = expectDefined(state.blockBounds("sticky-plan"), "Plan's bounds");
  const book = expectDefined(state.blockBounds("sticky-book"), "Book's bounds");
  const middle = (rect: Rect) => ({
    x: rect.x + rect.w / 2,
    y: rect.y + rect.h / 2,
  });
  await dragOnCanvas(state.canvas, middle(plan), middle(book), { steps: 12 });
  await waitUntil(
    () => state.connectors().length === before + 2,
    "a line between the stickies",
  );
  const joined = expectDefined(state.connectors().at(-1), "the joining line");
  expectSameList(
    [joined.from, joined.to],
    ["sticky-plan", "sticky-book"],
    "from Plan to Book",
  );
}

/**
 * Drags Book from the right of Plan to its left, past it: in every frame of the drag the line's
 * end follows Book where the drag has it, and once dropped the `auto` end has flipped to Book's
 * right side (#52). One Ctrl+Z puts Book back and the end back on its left side.
 */
export async function connectorsFollowTheirBlocks(): Promise<void> {
  const state = await settledHarness();
  const line = "line-auto";
  const before = expectDefined(state.connectorPaths().get(line), "the line's path").end;
  const book = expectDefined(state.blockBounds("sticky-book"), "Book's bounds");
  const plan = expectDefined(state.blockBounds("sticky-plan"), "Plan's bounds");
  const from = { x: book.x + book.w / 2, y: book.y + book.h / 2 };
  const to = { x: plan.x - plan.w * 1.5, y: from.y };
  let followed = 0;
  await dragOnCanvas(state.canvas, from, to, {
    steps: 10,
    // Each frame of the drag draws the line to where Book is now, not where it was.
    onStep: () => {
      const end = state.connectorPaths().get(line)?.end;
      if (end !== undefined && end.x !== before.x) followed++;
    },
  });
  expectTrue(
    followed >= 5,
    `the line's end following Book during the drag (${followed} frames)`,
  );
  await waitUntil(
    () => (state.block("sticky-book")?.x ?? 0) < 0,
    "Book dropped left of Plan",
  );
  await waitUntil(() => {
    const end = state.connectorPaths().get(line)?.end;
    const moved = state.blockBounds("sticky-book");
    if (end === undefined || moved === undefined) return false;
    const right = onScreen(state.camera(), end).x - (moved.x + moved.w);
    return Math.abs(right) <= EDGE_PIXELS;
  }, "the line's end on Book's right side");
  await pressKey("z", { ctrlKey: true });
  await waitUntil(
    () => (state.block("sticky-book")?.x ?? 0) > 0,
    "Book back on the right",
  );
  // Book glides back (#510), and the line's end follows it there.
  await waitUntil(() => {
    const end = state.connectorPaths().get(line)?.end;
    const bounds = state.blockBounds("sticky-book");
    return end !== undefined && bounds !== undefined &&
      edgeDistance(onScreen(state.camera(), end), bounds) <= EDGE_PIXELS;
  }, "the line's end back on Book");
  checkEnd(
    state,
    expectDefined(state.connectorPaths().get(line), "the line's path").end,
    "sticky-book",
    "left",
    "end",
  );
}

/**
 * Hovers Ask, checks its four connection dots show, and drags its right dot onto Book's left
 * side: one new connector from Ask's right side to Book's left (#113).
 */
export async function connectFromADot(): Promise<void> {
  const state = await settledHarness();
  const before = state.connectors().length;
  const ask = expectDefined(state.blockBounds("sticky-ask"), "Ask's bounds");
  // Hovering Ask shows its dots; the right dot is dragged onto Book's left side.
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
  const dot = dotOnScreen(state, ask, "right");
  const book = expectDefined(state.blockBounds("sticky-book"), "Book's bounds");
  await dragOnCanvas(state.canvas, dot, {
    x: book.x + 3,
    y: book.y + book.h / 2,
  }, { steps: 12 });
  await waitUntil(
    () => state.connectors().length === before + 1,
    "a new connector",
  );
  const made = expectDefined(state.connectors().at(-1), "the new connector");
  expectSameList(
    [made.from, made.fromAnchor, made.to, made.toAnchor],
    ["sticky-ask", "right", "sticky-book", "left"],
    "from Ask's right side to Book's left",
  );
}

/**
 * Drags Ask's right dot onto the middle of Book's body, away from its sides and outline: the
 * new connector ends on the whole block, anchored `auto` (#504).
 */
export async function connectToABlockBody(): Promise<void> {
  const state = await settledHarness();
  const before = state.connectors().length;
  const ask = expectDefined(state.blockBounds("sticky-ask"), "Ask's bounds");
  // Hovering Ask shows its dots; the right dot is dragged onto Book's body.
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
  const dot = dotOnScreen(state, ask, "right");
  const book = expectDefined(state.blockBounds("sticky-book"), "Book's bounds");
  const body = { x: book.x + book.w * 0.4, y: book.y + book.h * 0.4 };
  await dragOnCanvas(state.canvas, dot, body, { steps: 12 });
  await waitUntil(
    () => state.connectors().length === before + 1,
    "a new connector",
  );
  const made = expectDefined(state.connectors().at(-1), "the new connector");
  expectSameList(
    [made.from, made.fromAnchor, made.to, made.toAnchor],
    ["sticky-ask", "right", "sticky-book", "auto"],
    "from Ask's right side to the whole of Book",
  );
}

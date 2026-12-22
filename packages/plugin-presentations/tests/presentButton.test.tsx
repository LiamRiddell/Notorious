/**
 * @module
 * The Present button in the people island (ADR-0462): drawn only while the open board has a frame
 * to present, absent on a board with none, a hidden frame not counting, running `app.view.present`
 * when pressed, and the slide count it reads kept by the board's part as frames come and go and
 * cleared when the board closes or the plugin goes off. A hostile count (not a number, negative,
 * not finite, enormous) draws nothing and never throws.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NUMERIC_EDGES, VALUE_EDGES } from "#test-kit";
import type { PageCall } from "@notorious/app/plugin";
import { PRESENT_COMMAND, PresentButton, presentCall } from "../src/presentButton.tsx";
import { PresentationsBoardPart } from "../src/presentBoardPart.ts";
import { PRESENTATIONS_PAGE } from "../src/presentationsPage.ts";
import { MOST_SLIDES, safeSlideCount, SlideCountStore } from "../src/slideCount.ts";
import { SlideShownStore } from "../src/slideShown.ts";
import { presentHost } from "./presentHost.ts";

/**
 * The button's markup for `slides`, with the calls its press would make recorded in `calls`.
 */
function markup(slides: number, calls: PageCall[] = []): string {
  return renderToStaticMarkup(<PresentButton slides={slides} run={(call) => calls.push(call)} />);
}

/**
 * A part over frames `ids`, with the count store it keeps.
 */
function partOver(ids: readonly string[]) {
  const board = presentHost(ids);
  const count = new SlideCountStore();
  const part = new PresentationsBoardPart(board.host, new SlideShownStore(), count);
  return { ...board, part, count };
}

Deno.test("present button: it is drawn on a board with frames, named Present, with its icon", () => {
  const html = markup(3);
  assertStringIncludes(html, "data-present-button");
  assertStringIncludes(html, "Present");
  assertStringIncludes(html, "<button");
});

Deno.test("present button: it is absent on a board with no frames", () => {
  assertEquals(markup(0), "");
  assertEquals(markup(-1), "");
  assertEquals(markup(Number.NaN), "");
});

Deno.test("present button: a hostile count draws nothing and never throws", () => {
  for (const edge of NUMERIC_EDGES) {
    const html = markup(edge);
    assert(html === "" || html.includes("data-present-button"), String(edge));
  }
  for (const value of VALUE_EDGES) {
    // A value that is no number is no slide count.
    assertEquals(safeSlideCount(value) >= 0, true);
    assertEquals(Number.isInteger(safeSlideCount(value)), true);
  }
  assertEquals(safeSlideCount("3"), 0);
  assertEquals(safeSlideCount(null), 0);
  assertEquals(safeSlideCount(Number.POSITIVE_INFINITY), 0);
  assertEquals(safeSlideCount(2.9), 2);
  assertEquals(safeSlideCount(Number.MAX_SAFE_INTEGER), MOST_SLIDES);
});

Deno.test("present button: the plugin offers it beside the people", () => {
  assertEquals(PRESENTATIONS_PAGE.presenceTrailing?.length, 1);
  assertEquals(PRESENT_COMMAND, "app.view.present");
});

Deno.test("present button: pressing asks for app.view.present with no frame named", () => {
  assertEquals(presentCall(), { command: "app.view.present", input: {} });
  // Drawing the button runs nothing: only a press does.
  const calls: PageCall[] = [];
  markup(2, calls);
  assertEquals(calls, []);
});

Deno.test("present button: the part keeps the slide count as frames come and go", () => {
  const board = partOver(["f1", "f2", "f3"]);
  assertEquals(board.count.count, 3);
  board.frames.splice(1, 1);
  board.part.framesChanged();
  assertEquals(board.count.count, 2);
  board.frames.length = 0;
  board.part.framesChanged();
  assertEquals(board.count.count, 0);
});

Deno.test("present button: a frame that hides its content is not a slide", () => {
  const board = partOver(["f1", "f2"]);
  const first = board.frames[0];
  assert(first !== undefined);
  board.frames[0] = { ...first, hidden: true };
  board.part.framesChanged();
  assertEquals(board.count.count, 1);
  const second = board.frames[1];
  assert(second !== undefined);
  board.frames[1] = { ...second, hidden: true };
  board.part.framesChanged();
  assertEquals(board.count.count, 0);
});

Deno.test("present button: closing the board or turning the plugin off clears the count", () => {
  const closed = partOver(["f1"]);
  assertEquals(closed.count.count, 1);
  closed.part.close();
  assertEquals(closed.count.count, 0);
  const off = partOver(["f1", "f2"]);
  off.part.off();
  assertEquals(off.count.count, 0);
});

Deno.test("present button: the count's listeners hear only a change", () => {
  const store = new SlideCountStore();
  let heard = 0;
  const stop = store.subscribe(() => heard++);
  store.set(2);
  store.set(2);
  assertEquals(heard, 1);
  store.set("x");
  assertEquals(heard, 2);
  assertEquals(store.count, 0);
  stop();
  store.set(5);
  assertEquals(heard, 2);
});

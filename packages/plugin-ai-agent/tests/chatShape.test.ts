/**
 * @module
 * The chat's shape machine (agent chat step 4, docs/features/agent-chat.md section 3.1): every
 * edge of the state diagram and every guard, the rules the diagram does not draw, and the paths real
 * people take (the window narrowing with the chat docked, the screen changing under a floating
 * panel, Escape from every shape, a request the screen does not offer). Pure: no DOM.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  CHAT_SHAPES,
  type ChatScreen,
  type ChatShape,
  defaultOpenShape,
  INITIAL_SHAPE_STATE,
  reduceShape,
  restingShape,
  type ShapeEvent,
  shapeOffered,
  type ShapeState,
} from "../src/chatShape.ts";

/**
 * A state in `shape` on `screen`, as the layer would have left it.
 */
function at(shape: ChatShape, screen: ChatScreen, extra: Partial<ShapeState> = {}): ShapeState {
  const boardShape = shape === "bar" || shape === "floating" || shape === "docked" ? shape : "bar";
  return { ...INITIAL_SHAPE_STATE, shape, screen, boardShape, ...extra };
}

/**
 * The shape after `event`, from `state`.
 */
function after(state: ShapeState, event: ShapeEvent): ChatShape {
  return reduceShape(state, event).state.shape;
}

Deno.test("shapes offered: a board offers the bar, panel, column and full screen, a plain screen the column and full screen", () => {
  for (const shape of ["bar", "floating", "docked", "fullScreen"] as const) {
    assert(shapeOffered(shape, "board", false), `${shape} on a board`);
  }
  assertFalse(shapeOffered("closed", "board", false));
  assert(shapeOffered("closed", "plain", false));
  assert(shapeOffered("docked", "plain", false));
  assert(shapeOffered("fullScreen", "plain", false));
  assertFalse(shapeOffered("bar", "plain", false));
  assertFalse(shapeOffered("floating", "plain", false));
});

Deno.test("shapes offered: nothing docks below bp-narrow, whatever the screen", () => {
  assertFalse(shapeOffered("docked", "board", true));
  assertFalse(shapeOffered("docked", "plain", true));
  assert(shapeOffered("floating", "board", true));
  assert(shapeOffered("fullScreen", "plain", true));
});

Deno.test("the defaults: floating on a board, docked elsewhere, full screen where nothing docks", () => {
  assertEquals(defaultOpenShape("board", false), "floating");
  assertEquals(defaultOpenShape("board", true), "floating");
  assertEquals(defaultOpenShape("plain", false), "docked");
  assertEquals(defaultOpenShape("plain", true), "fullScreen");
  assertEquals(restingShape("board"), "bar");
  assertEquals(restingShape("plain"), "closed");
});

Deno.test("expand: the bar becomes the panel with the keyboard in the composer", () => {
  const outcome = reduceShape(at("bar", "board"), { kind: "expand" });
  assertEquals(outcome.state.shape, "floating");
  assert(outcome.changed);
  assertEquals(outcome.focus, "composer");
  assertEquals(outcome.refusal, null);
});

Deno.test("expand: from any other shape it does nothing, and from closed it opens", () => {
  for (const shape of ["floating", "docked", "fullScreen"] as const) {
    assertFalse(reduceShape(at(shape, "board"), { kind: "expand" }).changed, shape);
  }
  assertEquals(after(at("closed", "plain"), { kind: "expand" }), "docked");
});

Deno.test("collapse and close: the bar on a board, closed elsewhere, from every open shape", () => {
  for (const shape of ["floating", "docked", "fullScreen"] as const) {
    assertEquals(after(at(shape, "board"), { kind: "collapse" }), "bar", shape);
    assertEquals(after(at(shape, "board"), { kind: "close" }), "bar", shape);
  }
  for (const shape of ["docked", "fullScreen"] as const) {
    assertEquals(after(at(shape, "plain"), { kind: "collapse" }), "closed", shape);
    assertEquals(after(at(shape, "plain"), { kind: "close" }), "closed", shape);
  }
  assertEquals(reduceShape(at("floating", "board"), { kind: "close" }).focus, "back");
});

Deno.test("close: the bar stays the bar and a closed chat stays closed, changing nothing", () => {
  assertFalse(reduceShape(at("bar", "board"), { kind: "close" }).changed);
  assertFalse(reduceShape(at("closed", "plain"), { kind: "close" }).changed);
});

Deno.test("dock: from the bar, the panel, full screen and closed; refused below bp-narrow by name", () => {
  for (const shape of ["bar", "floating", "fullScreen"] as const) {
    assertEquals(after(at(shape, "board"), { kind: "dock" }), "docked", shape);
  }
  assertEquals(after(at("closed", "plain"), { kind: "dock" }), "docked");
  const narrow = reduceShape(at("floating", "board", { narrow: true }), { kind: "dock" });
  assertEquals(narrow.refusal, "tooNarrow");
  assertFalse(narrow.changed);
  assertEquals(narrow.state.shape, "floating");
});

Deno.test("float: from the column or full screen on a board; refused without a canvas by name", () => {
  assertEquals(after(at("docked", "board"), { kind: "float" }), "floating");
  assertEquals(after(at("fullScreen", "board"), { kind: "float" }), "floating");
  assertEquals(after(at("bar", "board"), { kind: "float" }), "floating");
  const plain = reduceShape(at("docked", "plain"), { kind: "float" });
  assertEquals(plain.refusal, "needsCanvas");
  assertEquals(plain.state.shape, "docked");
});

Deno.test("full screen: from the panel and the column, and back to the shape it came from", () => {
  const fromPanel = reduceShape(at("floating", "board"), { kind: "fullScreen" });
  assertEquals(fromPanel.state.shape, "fullScreen");
  assertEquals(fromPanel.state.cameFrom, "floating");
  assertEquals(after(fromPanel.state, { kind: "fullScreen" }), "floating");
  const fromColumn = reduceShape(at("docked", "board"), { kind: "fullScreen" });
  assertEquals(fromColumn.state.cameFrom, "docked");
  assertEquals(after(fromColumn.state, { kind: "fullScreen" }), "docked");
  assertEquals(after(fromColumn.state, { kind: "leave" }), "docked");
});

Deno.test("full screen: leaving returns to the screen's default when the shape it came from is not offered", () => {
  const entered = reduceShape(at("floating", "board"), { kind: "fullScreen" }).state;
  const moved = reduceShape(entered, { kind: "screen", screen: "plain" }).state;
  assertEquals(moved.shape, "fullScreen");
  assertEquals(after(moved, { kind: "fullScreen" }), "docked");
  const narrow = reduceShape({ ...moved, narrow: true }, { kind: "fullScreen" });
  assertEquals(narrow.state.shape, "fullScreen");
});

Deno.test("leave: the panel collapses, full screen exits, the column and the bar give the keyboard back", () => {
  assertEquals(after(at("floating", "board"), { kind: "leave" }), "bar");
  for (const shape of ["docked", "bar"] as const) {
    const outcome = reduceShape(at(shape, "board"), { kind: "leave" });
    assertFalse(outcome.changed, shape);
    assertEquals(outcome.focus, "back", shape);
    assertEquals(outcome.state.shape, shape);
  }
  assertEquals(reduceShape(at("closed", "plain"), { kind: "leave" }).refusal, "nothingToDo");
});

Deno.test("toggle: rest opens, open collapses, on a board and off one", () => {
  assertEquals(after(at("bar", "board"), { kind: "toggle" }), "floating");
  assertEquals(after(at("floating", "board"), { kind: "toggle" }), "bar");
  assertEquals(after(at("docked", "board"), { kind: "toggle" }), "bar");
  assertEquals(after(at("fullScreen", "board"), { kind: "toggle" }), "bar");
  assertEquals(after(at("closed", "plain"), { kind: "toggle" }), "docked");
  assertEquals(after(at("docked", "plain"), { kind: "toggle" }), "closed");
  assertEquals(after(at("closed", "plain", { narrow: true }), { kind: "toggle" }), "fullScreen");
});

Deno.test("open: the named shape, the screen's default when none, refusals by name", () => {
  assertEquals(after(at("bar", "board"), { kind: "open" }), "floating");
  assertEquals(after(at("bar", "board"), { kind: "open", shape: "docked" }), "docked");
  assertEquals(after(at("bar", "board"), { kind: "open", shape: "full_screen" }), "fullScreen");
  assertEquals(after(at("floating", "board"), { kind: "open", shape: "bar" }), "bar");
  assertEquals(
    reduceShape(at("closed", "plain"), { kind: "open", shape: "floating" }).refusal,
    "needsCanvas",
  );
  assertEquals(
    reduceShape(at("closed", "plain"), { kind: "open", shape: "bar" }).refusal,
    "needsCanvas",
  );
  assertEquals(
    reduceShape(at("bar", "board", { narrow: true }), { kind: "open", shape: "docked" }).refusal,
    "tooNarrow",
  );
});

Deno.test("screen change: the bar goes with the board, the panel docks, the column and full screen stay", () => {
  assertEquals(after(at("bar", "board"), { kind: "screen", screen: "plain" }), "closed");
  assertEquals(after(at("floating", "board"), { kind: "screen", screen: "plain" }), "docked");
  assertEquals(after(at("docked", "board"), { kind: "screen", screen: "plain" }), "docked");
  assertEquals(after(at("fullScreen", "board"), { kind: "screen", screen: "plain" }), "fullScreen");
  const narrowPanel = at("floating", "board", { narrow: true });
  assertEquals(after(narrowPanel, { kind: "screen", screen: "plain" }), "fullScreen");
});

Deno.test("screen change: back on a board it rests as the bar, or floats where it floated", () => {
  assertEquals(after(at("closed", "plain"), { kind: "screen", screen: "board" }), "bar");
  const left = reduceShape(at("floating", "board"), { kind: "screen", screen: "plain" }).state;
  assertEquals(left.boardShape, "floating");
  assertEquals(after(left, { kind: "screen", screen: "board" }), "floating");
  const docked = reduceShape(at("docked", "board"), { kind: "screen", screen: "plain" }).state;
  assertEquals(after(docked, { kind: "screen", screen: "board" }), "docked");
});

Deno.test("screen change to the screen it is on changes nothing", () => {
  const outcome = reduceShape(at("floating", "board"), { kind: "screen", screen: "board" });
  assertFalse(outcome.changed);
});

Deno.test("narrowing: a docked chat floats on a board and goes full screen elsewhere, and returns when the window widens", () => {
  const board = reduceShape(at("docked", "board"), { kind: "narrow", narrow: true });
  assertEquals(board.state.shape, "floating");
  assert(board.state.returnDocked);
  assertEquals(after(board.state, { kind: "narrow", narrow: false }), "docked");
  const plain = reduceShape(at("docked", "plain"), { kind: "narrow", narrow: true });
  assertEquals(plain.state.shape, "fullScreen");
  assertEquals(after(plain.state, { kind: "narrow", narrow: false }), "docked");
});

Deno.test("narrowing: a person's own request ends the wait to return, so a widening window leaves the chat where they put it", () => {
  const narrowed = reduceShape(at("docked", "board"), { kind: "narrow", narrow: true }).state;
  const chosen = reduceShape(narrowed, { kind: "collapse" }).state;
  assertFalse(chosen.returnDocked);
  assertEquals(after(chosen, { kind: "narrow", narrow: false }), "bar");
  const floated = reduceShape(narrowed, { kind: "float" }).state;
  assertEquals(after(floated, { kind: "narrow", narrow: false }), "floating");
});

Deno.test("narrowing: the bar and the panel are untouched, and the same width changes nothing", () => {
  assertEquals(after(at("bar", "board"), { kind: "narrow", narrow: true }), "bar");
  assertEquals(after(at("floating", "board"), { kind: "narrow", narrow: true }), "floating");
  assertFalse(reduceShape(at("docked", "board"), { kind: "narrow", narrow: false }).changed);
});

Deno.test("hidden chrome: a docked or full screen chat collapses to the bar, and hidden is remembered", () => {
  for (const shape of ["docked", "fullScreen"] as const) {
    const outcome = reduceShape(at(shape, "board"), { kind: "hidden", hidden: true });
    assertEquals(outcome.state.shape, "bar", shape);
    assert(outcome.state.hidden);
  }
  const panel = reduceShape(at("floating", "board"), { kind: "hidden", hidden: true });
  assertEquals(panel.state.shape, "floating");
  assert(panel.state.hidden);
  assertFalse(reduceShape(panel.state, { kind: "hidden", hidden: true }).changed);
  assertFalse(reduceShape(panel.state, { kind: "hidden", hidden: false }).state.hidden);
});

Deno.test("hidden chrome on a screen with no canvas leaves the column where it is", () => {
  assertEquals(after(at("docked", "plain"), { kind: "hidden", hidden: true }), "docked");
});

Deno.test("every shape on every screen, narrow or not, takes every request without throwing and ends in a shape the screen offers or its resting shape", () => {
  const events: ShapeEvent[] = [
    { kind: "toggle" },
    { kind: "open" },
    { kind: "close" },
    { kind: "leave" },
    { kind: "expand" },
    { kind: "collapse" },
    { kind: "dock" },
    { kind: "float" },
    { kind: "fullScreen" },
  ];
  // Every shape on every screen, narrow or not, crossed with every request.
  const starts = CHAT_SHAPES.flatMap((shape) =>
    (["board", "plain"] as const).flatMap((screen) =>
      [false, true].map((narrow) => ({ shape, screen, narrow }))
    )
  );
  for (const { shape, screen, narrow } of starts) {
    for (const event of events) {
      const outcome = reduceShape(at(shape, screen, { narrow }), event);
      const next = outcome.state.shape;
      const fine = shapeOffered(next, screen, narrow) || next === shape;
      assert(fine, `${shape} on ${screen} narrow ${narrow} after ${event.kind} is ${next}`);
      if (outcome.refusal !== null) assertEquals(next, shape);
    }
  }
});

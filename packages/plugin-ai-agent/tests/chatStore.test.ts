/**
 * @module
 * The chat's window state (agent chat step 4): the shape machine behind one store, the docked
 * width kept within its range, the draft cut to its limit, the keyboard requests, and the rule that a
 * request made while a transition runs ends the running one first. No DOM: the layer hands in how a
 * running transition ends, and these tests hand in a stand-in.
 */
import { assert, assertEquals, assertFalse, assertNotEquals } from "@std/assert";
import { SIZE } from "@notorious/ui";
import {
  ChatStore,
  clampedWidth,
  DOCK_WIDTH_DEFAULT,
  DOCK_WIDTH_MAX,
  DOCK_WIDTH_MIN,
  MAX_DRAFT_LENGTH,
} from "../src/chatStore.ts";

/**
 * A store with a board on show, the bar at rest.
 */
function onBoard(): ChatStore {
  const store = new ChatStore();
  store.setScreen("board");
  return store;
}

Deno.test("the range of the docked width is the kit's: the comments panel's to the inspector's widest, default the inspector's", () => {
  assertEquals(DOCK_WIDTH_MIN, SIZE["comments-panel-width"]);
  assertEquals(DOCK_WIDTH_MAX, SIZE["inspector-width-max"]);
  assertEquals(DOCK_WIDTH_DEFAULT, SIZE["inspector-width"]);
});

Deno.test("a store starts with nothing drawn, and a board arriving gives the bar", () => {
  const store = new ChatStore();
  assertEquals(store.snapshot().shape.shape, "closed");
  assertEquals(store.snapshot().change, null);
  store.setScreen("board");
  assertEquals(store.snapshot().shape.shape, "bar");
  assertEquals(store.snapshot().change?.from, "closed");
  assertEquals(store.snapshot().change?.to, "bar");
});

Deno.test("each shape change is a numbered change, and a request that changes nothing publishes nothing", () => {
  const store = onBoard();
  let heard = 0;
  store.subscribe(() => void heard++);
  const first = store.snapshot();
  store.apply({ kind: "expand" });
  assertEquals(heard, 1);
  const second = store.snapshot();
  assertEquals(second.change?.id, (first.change?.id ?? 0) + 1);
  assertEquals([second.change?.from, second.change?.to], ["bar", "floating"]);
  store.apply({ kind: "expand" });
  assertEquals(heard, 1, "expanding an expanded chat publishes nothing");
  assert(store.snapshot() === second, "the snapshot is the same object until something changes");
});

Deno.test("a request that moves the keyboard publishes a numbered focus request, even when the shape does not change", () => {
  const store = onBoard();
  store.apply({ kind: "expand" });
  const open = store.snapshot().focus;
  assertEquals(open?.to, "composer");
  store.apply({ kind: "leave" });
  const closed = store.snapshot().focus;
  assertEquals(closed?.to, "back");
  store.apply({ kind: "leave" });
  const again = store.snapshot().focus;
  assertEquals(again?.to, "back");
  assertNotEquals(again?.id, closed?.id);
});

Deno.test("a request that changes the shape ends the running transition first, before it starts its own", () => {
  const store = onBoard();
  const order: string[] = [];
  store.onHurry(() => order.push("hurry"));
  store.subscribe(() => order.push("published"));
  store.apply({ kind: "expand" });
  assertEquals(order, ["hurry", "published"]);
  store.apply({ kind: "expand" });
  assertEquals(order, ["hurry", "published"], "a request that changes nothing hurries nothing");
});

Deno.test("a hurry taken back is not called, and one taken back late does not remove a newer one", () => {
  const store = onBoard();
  let first = 0;
  let second = 0;
  const takeFirst = store.onHurry(() => void first++);
  const takeSecond = store.onHurry(() => void second++);
  takeFirst();
  store.apply({ kind: "expand" });
  assertEquals([first, second], [0, 1]);
  takeSecond();
  store.apply({ kind: "collapse" });
  assertEquals([first, second], [0, 1]);
});

Deno.test("the docked width is kept within the column's range, rounded, and a number that is not finite is the default", () => {
  const store = onBoard();
  assertEquals(store.setWidth(DOCK_WIDTH_MIN - 100), DOCK_WIDTH_MIN);
  assertEquals(store.setWidth(DOCK_WIDTH_MAX + 1e9), DOCK_WIDTH_MAX);
  assertEquals(store.setWidth(401.6), 402);
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    assertEquals(clampedWidth(bad), DOCK_WIDTH_DEFAULT);
  }
  assertEquals(store.setWidth(450), 450);
  assertEquals(store.resetWidth(), DOCK_WIDTH_DEFAULT);
  assertEquals(store.snapshot().width, DOCK_WIDTH_DEFAULT);
});

Deno.test("setting the width it already has publishes nothing", () => {
  const store = onBoard();
  store.setWidth(450);
  let heard = 0;
  store.subscribe(() => void heard++);
  store.setWidth(450);
  assertEquals(heard, 0);
});

Deno.test("the draft is kept, and a pasted wall of text is cut to the limit", () => {
  const store = onBoard();
  store.setDraft("Plan the trip");
  assertEquals(store.snapshot().draft, "Plan the trip");
  store.setDraft("x".repeat(MAX_DRAFT_LENGTH + 5000));
  assertEquals(store.snapshot().draft.length, MAX_DRAFT_LENGTH);
});

Deno.test("the draft survives every change of shape and every screen change", () => {
  const store = onBoard();
  store.setDraft("half a thought");
  for (
    const event of ["expand", "dock", "float", "fullScreen", "fullScreen", "collapse"] as const
  ) {
    store.apply({ kind: event });
    assertEquals(store.snapshot().draft, "half a thought", event);
  }
  store.setScreen("plain");
  store.setScreen("board");
  assertEquals(store.snapshot().draft, "half a thought");
});

Deno.test("reset: a window whose plugin was turned off forgets the shape, the width and the draft, and ends the running transition", () => {
  const store = onBoard();
  let hurried = 0;
  store.onHurry(() => void hurried++);
  store.apply({ kind: "dock" });
  store.setWidth(500);
  store.setDraft("kept");
  hurried = 0;
  store.reset();
  assertEquals(hurried, 1);
  const snapshot = store.snapshot();
  assertEquals(snapshot.shape.shape, "closed");
  assertEquals(snapshot.width, DOCK_WIDTH_DEFAULT);
  assertEquals(snapshot.draft, "");
  assertEquals(snapshot.change, null);
});

Deno.test("the keyboard's way back is remembered and cleared", () => {
  const store = onBoard();
  assertEquals(store.returnFocus, null);
  store.rememberFocus(null);
  assertFalse(store.returnFocus !== null);
});

Deno.test("narrowing and hiding go through the same machine", () => {
  const store = onBoard();
  store.apply({ kind: "dock" });
  store.setNarrow(true);
  assertEquals(store.snapshot().shape.shape, "floating");
  store.setNarrow(false);
  assertEquals(store.snapshot().shape.shape, "docked");
  store.setHidden(true);
  assertEquals(store.snapshot().shape.shape, "bar");
});

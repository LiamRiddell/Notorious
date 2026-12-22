/**
 * @module
 * Arranging the pinned tools inside the More tools panel (ADR-0465): the tools the list can move,
 * placing and stepping within bounds, where a drag lands, the keyboard's pick up, move, drop and
 * cancel, one `app.tool.reorder` per drop however far it went, undo one drop at a time, the words
 * said at each step, and hostile input (prototype words, a tool that is not there, an oversized
 * list) leaving the order whole. The drawn list shows grips, an accessible name for each and a
 * live region.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MAX_PINNED } from "../src/railLayout.ts";
import {
  droppedAt,
  dropStep,
  grabTool,
  keyStep,
  movableTools,
  ORDER_AT_REST,
  type OrderState,
  placedAt,
  reorderCall,
  stepHeld,
} from "../src/toolsOrder.ts";
import { ToolsOrderList } from "../src/toolsOrderList.tsx";
import { orderedRows } from "../src/toolsPanel.tsx";
import { type RailSlot, SELECT_SLOT } from "../src/toolSlots.ts";

const IDS = ["sticky", "text", "pen", "frame"];
const nameOf = (id: string): string => id.toUpperCase();

Deno.test("movableTools: Select and Hand, repeats and the overflow are left out", () => {
  assertEquals(movableTools(["select", "a", "b", "a", "select"]), ["a", "b"]);
  const many = Array.from({ length: 200 }, (_, at) => `tool${at}`);
  assertEquals(movableTools(["select", ...many]).length, MAX_PINNED - 1);
  assertEquals(movableTools([]), []);
});

Deno.test("placedAt: a tool is put at a place among the others, held in range", () => {
  assertEquals(placedAt(IDS, "pen", 0), ["pen", "sticky", "text", "frame"]);
  assertEquals(placedAt(IDS, "sticky", 3), ["text", "pen", "frame", "sticky"]);
  assertEquals(placedAt(IDS, "sticky", 99), ["text", "pen", "frame", "sticky"]);
  assertEquals(placedAt(IDS, "sticky", -4), IDS);
  assertEquals(placedAt(IDS, "sticky", Number.NaN), IDS);
  assertEquals(placedAt(IDS, "ghost", 1), IDS);
});

Deno.test("stepHeld: one place at a time, and still at either end", () => {
  const held = grabTool(IDS, "text");
  assert(held !== null);
  assertEquals(stepHeld(held, -1).order, ["text", "sticky", "pen", "frame"]);
  assertEquals(stepHeld(held, 1).order, ["sticky", "pen", "text", "frame"]);
  const top = grabTool(IDS, "sticky");
  assert(top !== null);
  assertEquals(stepHeld(top, -1), top);
  const bottom = grabTool(IDS, "frame");
  assert(bottom !== null);
  assertEquals(stepHeld(bottom, 1), bottom);
  assertEquals(grabTool(IDS, "ghost"), null);
});

Deno.test("droppedAt: before or after a row, counted among the others", () => {
  // Row 0 dropped after row 2 of 4 lands in place 2; before row 3, also place 2.
  assertEquals(droppedAt(0, 2, "after", 4), 2);
  assertEquals(droppedAt(0, 3, "before", 4), 2);
  assertEquals(droppedAt(3, 0, "before", 4), 0);
  assertEquals(droppedAt(3, 0, "after", 4), 1);
  assertEquals(droppedAt(1, 1, "before", 4), 1);
  assertEquals(droppedAt(0, 99, "after", 4), 3);
});

Deno.test("reorderCall: the whole rail, Select and Hand first", () => {
  assertEquals(reorderCall(["pen", "text"]), {
    command: "app.tool.reorder",
    input: { tools: ["select", "pen", "text"] },
  });
});

/**
 * Runs `keys` on the grip of `id`, answering the last state and every command run.
 */
function press(
  start: OrderState,
  id: string,
  keys: readonly Parameters<typeof keyStep>[3][],
  ids: readonly string[] = IDS,
) {
  let state = start;
  const calls: unknown[] = [];
  const words: string[] = [];
  for (const key of keys) {
    const step = keyStep(state, ids, id, key, nameOf);
    state = step.state;
    if (step.call !== null) calls.push(step.call);
    if (step.say !== null) words.push(`${step.say.key}:${step.say.values.place}`);
  }
  return { state, calls, words };
}

Deno.test("keyboard: pick up, move twice and drop is one reorder, with every step said", () => {
  const done = press(ORDER_AT_REST, "sticky", ["space", "down", "down", "space"]);
  assertEquals(done.calls, [reorderCall(["text", "pen", "sticky", "frame"])]);
  assertEquals(done.words, ["tls.grabbed:1", "tls.moved:2", "tls.moved:3", "tls.dropped:3"]);
  assertEquals(done.state.held, null);
  assertEquals(done.state.undo, [IDS]);
});

Deno.test("keyboard: dropping where it began runs nothing and keeps no undo", () => {
  const done = press(ORDER_AT_REST, "text", ["space", "up", "down", "space"]);
  assertEquals(done.calls, []);
  assertEquals(done.state.undo, []);
});

Deno.test("keyboard: Escape and leaving the grip put it back and run nothing", () => {
  const escaped = press(ORDER_AT_REST, "pen", ["space", "up", "up", "escape"]);
  assertEquals(escaped.calls, []);
  assertEquals(escaped.state.held, null);
  assertEquals(escaped.words.at(-1), "tls.canceled:3");
  const left = press(ORDER_AT_REST, "pen", ["space", "up", "blur"]);
  assertEquals(left.state.held, null);
  assertEquals(left.calls, []);
});

Deno.test("keyboard: a blur of another grip while one is held changes nothing", () => {
  const held = press(ORDER_AT_REST, "pen", ["space"]).state;
  const step = keyStep(held, IDS, "text", "blur", nameOf);
  assertEquals(step.used, false);
  assertEquals(step.state, held);
});

Deno.test("keyboard: an arrow with nothing held walks to the next grip; Escape is not used", () => {
  const down = keyStep(ORDER_AT_REST, IDS, "text", "down", nameOf);
  assertEquals([down.walk, down.used, down.call], [1, true, null]);
  assertEquals(keyStep(ORDER_AT_REST, IDS, "text", "up", nameOf).walk, -1);
  assertEquals(keyStep(ORDER_AT_REST, IDS, "text", "escape", nameOf).used, false);
});

Deno.test("keyboard: a tool the list does not hold cannot be picked up", () => {
  for (const word of ["ghost", ...PROTOTYPE_WORDS]) {
    const step = keyStep(ORDER_AT_REST, IDS, word, "space", nameOf);
    assertEquals([step.used, step.call, step.state.held], [false, null, null], word);
  }
});

Deno.test("undo: each drop is taken back in turn, newest first, one command each", () => {
  const first = press(ORDER_AT_REST, "sticky", ["space", "down", "space"]);
  assertEquals(first.state.undo.length, 1);
  const afterFirst = ["text", "sticky", "pen", "frame"];
  const second = press(first.state, "frame", ["space", "up", "space"], afterFirst);
  assertEquals(second.state.undo.length, 2);
  const afterSecond = ["text", "sticky", "frame", "pen"];
  const undoOne = press(second.state, "text", ["undo"], afterSecond);
  assertEquals(undoOne.calls, [reorderCall(afterFirst)]);
  assertEquals(undoOne.state.undo.length, 1);
  const undoTwo = press(undoOne.state, "text", ["undo"], afterFirst);
  assertEquals(undoTwo.calls, [reorderCall(IDS)]);
  assertEquals(undoTwo.state.undo, []);
  // Nothing left to undo: the key is not used, so the board's own undo gets it.
  assertEquals(keyStep(undoTwo.state, IDS, "text", "undo", nameOf).used, false);
});

Deno.test("undo: when the pinned tools changed meanwhile the old order is dropped, not applied", () => {
  const first = press(ORDER_AT_REST, "sticky", ["space", "down", "space"]);
  const step = keyStep(first.state, ["text", "sticky", "pen"], "text", "undo", nameOf);
  assertEquals(step.call, null);
  assertEquals(step.state.undo, []);
});

Deno.test("undo: the undo stack is bounded", () => {
  let state: OrderState = ORDER_AT_REST;
  for (let at = 0; at < 60; at++) {
    state = press(
      state,
      "sticky",
      ["space", "down", "space"],
      at % 2 === 0 ? IDS : ["text", "sticky", "pen", "frame"],
    ).state;
  }
  assert(state.undo.length <= 20);
});

Deno.test("drag: a drop is one reorder, a drop in place runs nothing, a stranger is ignored", () => {
  const moved = dropStep(ORDER_AT_REST, IDS, "sticky", "pen", "after", nameOf);
  assertEquals(moved.call, reorderCall(["text", "pen", "sticky", "frame"]));
  assertEquals(moved.say?.key, "tls.dropped");
  assertEquals(moved.say?.values.place, 3);
  const same = dropStep(ORDER_AT_REST, IDS, "text", "text", "before", nameOf);
  assertEquals(same.call, null);
  assertEquals(dropStep(ORDER_AT_REST, IDS, "ghost", "pen", "after", nameOf).used, false);
  assertEquals(dropStep(ORDER_AT_REST, IDS, "pen", "__proto__", "after", nameOf).used, false);
});

/**
 * A stand-in slot.
 */
function slot(id: string, label: string): RailSlot {
  return Object.freeze({
    id,
    place: 2,
    tools: Object.freeze([]),
    keys: Object.freeze([]),
    variants: Object.freeze([]),
    face: () => ({ icon: "square", label, key: "K" }),
    press: () => ({ command: "app.tool.set", input: { tool: id } }),
  });
}

Deno.test("orderedRows: the pinned tools in rail order, without Select and Hand or a missing slot", () => {
  const slots = [SELECT_SLOT, slot("sticky", "Sticky note"), slot("pen", "Pen")];
  assertEquals(
    orderedRows(slots, ["select", "pen", "ghost", "sticky", "pen"]).map((row) => row.id),
    ["pen", "sticky"],
  );
});

Deno.test("the list draws a grip, a name and a live region for each tool", () => {
  const rows = [{ id: "sticky", icon: "note", label: "Sticky note" }, {
    id: "pen",
    icon: "pen",
    label: "Pen",
  }];
  const html = renderToStaticMarkup(<ToolsOrderList rows={rows} run={() => {}} />);
  assertStringIncludes(html, 'data-tool-order-row="sticky"');
  assertStringIncludes(html, 'data-tool-order-grip="pen"');
  assertStringIncludes(html, "Move Pen");
  assertStringIncludes(html, 'aria-live="polite"');
  assertStringIncludes(html, 'draggable="true"');
  assert(!html.includes("data-tools-insertion"), "no insertion line at rest");
});

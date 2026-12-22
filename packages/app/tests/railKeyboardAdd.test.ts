/**
 * @module
 * The keyboard route of a drag from the rail (railKeyboardAdd.ts, #1739): Enter on a tool that adds
 * a block, or on one of its flyout's choices, adds it with the one `app.board.add` a drop runs and
 * no point, which the command reads as the middle of the view; a tool that adds no block makes no
 * call and keeps arming. Hostile: a choice the slot does not offer, a slot named like a prototype
 * word, a kept choice that is not a string.
 */
import "#sticky-page";
import "./frameStandIns.ts";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { dropCalls } from "../src/railDrag.ts";
import {
  ENTER_CLICK_WINDOW,
  keptChoice,
  keyboardAddCall,
  newRailKeyboard,
  noteRailClick,
  noteRailKey,
} from "../src/railKeyboardAdd.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";

/**
 * The slot whose tools hold `tool`.
 */
function slotOf(tool: string) {
  return RAIL_SLOTS.find((slot) => slot.tools.some((each) => each === tool));
}

Deno.test("keyboard add: Enter on a tool that adds a block adds its kind with no point", () => {
  assertEquals(keyboardAddCall(slotOf("sticky"), null), {
    command: "app.board.add",
    input: { kind: "sticky" },
  });
  assertEquals(keyboardAddCall(slotOf("frame"), undefined), {
    command: "app.board.add",
    input: { kind: "frame" },
  });
});

Deno.test("keyboard add: it is the call a drop runs, less the point", () => {
  const sticky = slotOf("sticky");
  const choice = sticky?.variants.find((variant) => variant.tool === undefined)?.id;
  assert(choice !== undefined, "the sticky offers a choice");
  const call = keyboardAddCall(sticky, choice);
  const drop = dropCalls({ slot: "sticky", kind: "sticky", variant: choice }, { x: 1, y: 2 })[0];
  assertEquals(call?.command, drop?.command);
  assertEquals(call?.input, { kind: "sticky", variant: choice });
});

Deno.test("keyboard add: a tool that adds no block makes no call and keeps arming", () => {
  assertEquals(keyboardAddCall(slotOf("select"), null), null);
  assertEquals(keyboardAddCall(slotOf("connect"), null), null);
  assertEquals(keyboardAddCall(undefined, null), null);
});

Deno.test("keyboard add: a choice the slot does not offer is left out", () => {
  assertEquals(keyboardAddCall(slotOf("sticky"), "no-such-choice"), {
    command: "app.board.add",
    input: { kind: "sticky" },
  });
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(keyboardAddCall(slotOf("sticky"), word)?.input, { kind: "sticky" });
  }
  assertEquals(keyboardAddCall(slotOf("sticky"), "")?.input, { kind: "sticky" });
});

Deno.test("keyboard add: a choice that picks another tool is left out", () => {
  const sticky = slotOf("sticky");
  const first = sticky?.variants[0];
  assert(sticky !== undefined && first !== undefined, "the sticky offers a choice");
  // The same slot with its first choice made to pick the Select tool instead of a color.
  const mixed = { ...sticky, variants: [{ ...first, tool: "select" as const }] };
  assertEquals(keyboardAddCall(mixed, first.id), {
    command: "app.board.add",
    input: { kind: "sticky" },
  });
});

Deno.test("keyboard add: the kept choice is read as an own property only", () => {
  assertEquals(keptChoice({ sticky: "pink-m" }, "sticky"), "pink-m");
  assertEquals(keptChoice({}, "sticky"), null);
  for (const word of PROTOTYPE_WORDS) assertEquals(keptChoice({}, word), null);
  assertEquals(keptChoice(JSON.parse('{"__proto__": "x"}'), "__proto__"), "x");
});

Deno.test("keyboard add: only a click that an Enter just made adds a block", () => {
  const keyboard = newRailKeyboard();
  noteRailKey(keyboard, "Enter", false, 1_000);
  noteRailClick(keyboard, 0, 1_005);
  assertEquals([keyboard.pressed, keyboard.add], [true, true]);
  // The Enter is used up by its click: the next click with no pointer only arms.
  noteRailClick(keyboard, 0, 1_010);
  assertEquals([keyboard.pressed, keyboard.add], [true, false]);
});

Deno.test("keyboard add: Space, a script's click and a pointer's click never add", () => {
  const keyboard = newRailKeyboard();
  noteRailKey(keyboard, " ", false, 1_000);
  noteRailClick(keyboard, 0, 1_002);
  assertEquals([keyboard.pressed, keyboard.add], [true, false]);
  noteRailClick(keyboard, 0, 5_000);
  assertEquals(keyboard.add, false, "no key at all");
  noteRailKey(keyboard, "Enter", false, 6_000);
  noteRailClick(keyboard, 1, 6_001);
  assertEquals([keyboard.pressed, keyboard.add], [false, false], "a pointer made it");
});

Deno.test("keyboard add: a held Enter's repeats and any other key do not start or keep the window", () => {
  const keyboard = newRailKeyboard();
  noteRailKey(keyboard, "Enter", true, 1_000);
  noteRailClick(keyboard, 0, 1_001);
  assertEquals(keyboard.add, false, "a repeat alone is no press");
  noteRailKey(keyboard, "Enter", false, 2_000);
  noteRailKey(keyboard, "ArrowDown", false, 2_001);
  noteRailClick(keyboard, 0, 2_002);
  assertEquals(keyboard.add, false, "another key ended the window");
});

Deno.test("keyboard add: an Enter older than the window, or a clock that is no number, adds nothing", () => {
  const keyboard = newRailKeyboard();
  noteRailKey(keyboard, "Enter", false, 1_000);
  noteRailClick(keyboard, 0, 1_000 + ENTER_CLICK_WINDOW + 1);
  assertEquals(keyboard.add, false);
  noteRailKey(keyboard, "Enter", false, 1_000);
  noteRailClick(keyboard, 0, 900);
  assertEquals(keyboard.add, false, "a clock that stepped back");
  for (const edge of [Number.NaN, Number.POSITIVE_INFINITY]) {
    noteRailKey(keyboard, "Enter", false, edge);
    noteRailClick(keyboard, 0, 1_000);
    assertEquals(keyboard.add, false);
    noteRailKey(keyboard, "Enter", false, 1_000);
    noteRailClick(keyboard, 0, edge);
    assertEquals(keyboard.add, false);
  }
});

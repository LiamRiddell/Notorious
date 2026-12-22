/**
 * @module
 * The board's place in the keyboard's order (#186): F6 and Shift+F6 go from region to region,
 * with or without a selection; other modifiers with F6 and an edit open run nothing; the regions
 * come in the window's order; and Escape or B on a toolbar gives the keyboard back to the board.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { REGION_ORDER, regionElement } from "../src/boardFocus.ts";
import { toolbarStep } from "../src/toolbarKeys.ts";
import { keyBoard } from "./keyboardHelpers.ts";

Deno.test("regions: F6 goes to the next region and Shift+F6 to the one before", () => {
  const board = keyBoard({ selection: [] });
  assertEquals(board.press("F6"), "handled");
  assertEquals(board.press("F6", { shiftKey: true }), "handled");
  assertEquals(board.log, ["region 1", "region -1"]);
  // A selection changes nothing: F6 still leaves the board.
  const selected = keyBoard({ selection: ["n1"] });
  selected.press("F6");
  assertEquals(selected.log, ["region 1"]);
  // Single-key shortcuts turned off leave F6 working: it is no single character.
  const quiet = keyBoard({ selection: [] });
  quiet.singleKeys = false;
  quiet.press("F6");
  assertEquals(quiet.log, ["region 1"]);
});

Deno.test("regions: the window's order, title bar first, the board's own parts after it and the toasts last", () => {
  assertEquals(REGION_ORDER[0], "title");
  assertEquals(REGION_ORDER.at(-1), "toasts");
  assertEquals(REGION_ORDER.indexOf("toolbar") > REGION_ORDER.indexOf("board"), true);
  assertEquals(Object.isFrozen(REGION_ORDER), true);
});

Deno.test("hostile: F6 with Ctrl, Alt or Cmd, or in an edit, moves nothing", () => {
  for (const modifiers of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    const board = keyBoard({ selection: [] });
    board.press("F6", modifiers);
    assertEquals(
      board.log.filter((line) => line.startsWith("region")),
      [],
      JSON.stringify(modifiers),
    );
  }
  // In an edit F6 is the editor's.
  const editing = keyBoard({ selection: ["n1"], editing: true });
  editing.press("F6");
  assertEquals(editing.log.filter((line) => line.startsWith("region")), []);
  // A key named like F6 but not it, or a prototype word, runs nothing.
  for (const key of [...PROTOTYPE_WORDS, "f6", "F66", "F", "Ｆ6", 6, null]) {
    const board = keyBoard({ selection: [] });
    board.press(key);
    assertEquals(board.log.filter((line) => line.startsWith("region")), [], String(key));
  }
});

Deno.test("toolbar keys: Escape and B give the keyboard back to the board", () => {
  for (const key of ["Escape", "b", "B"]) {
    assertEquals(toolbarStep(key, 0, 4, "horizontal"), { leave: true }, key);
    assertEquals(toolbarStep(key, 2, 4, "vertical"), { leave: true }, key);
  }
  // Arrows still move along the bar, and other letters do nothing.
  assertEquals(toolbarStep("ArrowRight", 0, 4, "horizontal"), { to: 1 });
  for (const key of ["v", "bb", "ｂ", "Backspace", ...PROTOTYPE_WORDS]) {
    assertEquals(toolbarStep(key, 0, 4, "horizontal"), undefined, key);
  }
});

/**
 * A page stand-in that answers every region query with `found`, as the page answers for a name two
 * elements carry.
 */
function pageOf<Part>(found: readonly Part[]) {
  return { querySelectorAll: (_selector: string) => found };
}

/**
 * An element that is, or is not, the board's own stop.
 */
function element(label: string, stop: boolean, shown = true) {
  return {
    label,
    hasAttribute: (name: string) => stop && name === "data-board-focus",
    getAttribute: (name: string) => name === "data-visible" && !shown ? "false" : null,
  };
}

Deno.test("regions: the board's stop stands for the board even when its island comes first (#2993)", () => {
  const island = element("island", false);
  const stop = element("stop", true);
  assertEquals(regionElement(pageOf([island, stop]), "board")?.label, "stop");
  assertEquals(regionElement(pageOf([stop, island]), "board")?.label, "stop");
  // With no stop drawn, the first element with the name stands for it, as before.
  assertEquals(regionElement(pageOf([island, element("other", false)]), "board")?.label, "island");
  assertEquals(regionElement(pageOf([]), "board"), null);
});

Deno.test("regions: two parts named chat (the cursor chat and the agent chat) stand for the one that is shown", () => {
  const hidden = element("agent chat, closed", false, false);
  const cursor = element("cursor chat", false);
  assertEquals(regionElement(pageOf([hidden, cursor]), "chat")?.label, "cursor chat");
  assertEquals(regionElement(pageOf([cursor, hidden]), "chat")?.label, "cursor chat");
  const both = [element("first", false), element("second", false)];
  assertEquals(regionElement(pageOf(both), "chat")?.label, "first", "both shown: the first");
  const none = [element("a", false, false), element("b", false, false)];
  assertEquals(
    regionElement(pageOf(none), "chat")?.label,
    "a",
    "none shown: the first, passed over later",
  );
});

import "#sticky-page";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import "./frameStandIns.ts";
import { renderToStaticMarkup } from "react-dom/server";
import { ownField } from "@notorious/validation";
import {
  BoardPrompt,
  moreEntries,
  openAgentSetup,
  promptShown,
  quickAdds,
  textKeepsWheel,
} from "../src/boardPrompt.tsx";
import { RAIL_SLOTS } from "../src/toolSlots.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { toolRows } from "../src/keyboard/shortcutGroups.ts";
import { addBlock } from "../src/edits.ts";
import {
  centeredOn,
  STARTING_POINTS,
  startingCalls,
  startingPoint,
} from "../src/startingPoints.ts";

const NOTHING = {
  addNote: () => {},
  ask: () => {},
  add: () => {},
  addStart: () => {},
  make: () => {},
};

Deno.test("prompt box: shown only on a loaded, empty board that was not hidden", () => {
  assertEquals(promptShown(true, 0, false), true);
  assertEquals(promptShown(false, 0, false), false, "not before the board's blocks arrive");
  assertEquals(promptShown(true, 1, false), false);
  assertEquals(promptShown(true, 0, true), false);
});

Deno.test("prompt box: renders the heading, the quick-add buttons and More, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <BoardPrompt actions={NOTHING} onClose={() => {}} autoFocus={false} />
      </div>,
    );
    assertStringIncludes(html, "What are you working on?");
    assertStringIncludes(html, "Enter adds it to the board");
    for (const quick of quickAdds(true)) {
      assertStringIncludes(html, typeof quick === "string" ? quick : quick.label ?? "");
    }
  }
});

Deno.test("prompt box: with a model it asks, with the switch and the plan placeholder (#1442)", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <BoardPrompt actions={NOTHING} onClose={() => {}} autoFocus={false} agents />
      </div>,
    );
    assertStringIncludes(html, "nui-prompt-box__switch");
    assertStringIncludes(html, 'data-mode="ask"');
    assertStringIncludes(html, "Ask an agent. Switch to a note");
    assertStringIncludes(html, "Describe what you want to plan");
    assertFalse(html.includes("nui-prompt-box__setup"), "no setup line once a model is added");
    assertFalse(/\bAI\b/.test(html), "the words say agent, never AI");
  }
  const none = renderToStaticMarkup(
    <BoardPrompt actions={NOTHING} onClose={() => {}} autoFocus={false} agents={false} />,
  );
  assertFalse(none.includes("nui-prompt-box__switch"), "no switch with nothing set up");
  assertStringIncludes(none, "nui-prompt-box__setup");
});

/**
 * Whether `value` is an object with `key` as its own field, whatever the field holds.
 */
function holdsField(value: unknown, key: string): boolean {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key);
}

Deno.test("prompt box: the first note holds the typed line, kept whole, at the point asked", () => {
  const { calls } = addBlock("note", { x: 100, y: 50 }, [], "b000000000001", "Flights: $450");
  const block = calls[0]?.input["block"];
  assertEquals(ownField(block, "text"), "Flights: $450");
  assertEquals([ownField(block, "x"), ownField(block, "y")], [100 - 160, 50 - 90]);
  // A multi-line plan and script-shaped text stay as they were typed.
  for (const text of ["rent = 1200\nfood = 400", "<script>alert(1)</script>", "‮evil"]) {
    const added = addBlock("note", { x: 0, y: 0 }, [], "b000000000002", text);
    assertEquals(ownField(added.calls[0]?.input["block"], "text"), text);
  }
  const empty = addBlock("note", { x: 0, y: 0 }, [], "b000000000003");
  assert(!holdsField(empty.calls[0]?.input["block"], "text"), "no text, no field");
  const frame = addBlock("frame", { x: 0, y: 0 }, [], "b000000000004", "ignored");
  assert(!holdsField(frame.calls[0]?.input["block"], "text"), "a frame holds no text");
});

Deno.test("More: a new sub board, a linked board, the templates, then the starting points, without Blank", () => {
  const added: string[] = [];
  const made: string[] = [];
  const entries = moreEntries((point) => added.push(point.id), (command) => made.push(command));
  assertEquals(entries.map((entry) => entry.label), [
    "New sub board",
    "Link a board",
    "Templates",
    "Budget",
    "Plan",
    "Mind map",
    "Brainstorm",
  ]);
  entries[3]?.run?.();
  assertEquals(added, ["budget"]);
  entries[0]?.run?.();
  entries[1]?.run?.();
  entries[2]?.run?.();
  // Each runs its registered view command, with no point: the block goes in the middle. The
  // images plugin's Image row joins with the plugin (ADR-0388).
  assertEquals(made, [
    "app.board.new_sub_board",
    "app.board.link_board",
    "app.templates.open",
  ]);
  // Without a runner the rows still draw and run nothing.
  moreEntries(() => {})[0]?.run?.();
});

Deno.test("setup line: opens Settings on Agents from anywhere, and the box draws no dialog of its own (#1214)", () => {
  for (const from of [null, "general", "vault", "agents"] as const) {
    useAppStore.getState().openSettings(from);
    openAgentSetup();
    assertEquals(useAppStore.getState().settings, "agents", `from ${String(from)}`);
  }
  // Pressed twice, as a double click does, it still lands on Agents once.
  openAgentSetup();
  assertEquals(useAppStore.getState().settings, "agents");
  useAppStore.getState().openSettings(null);
  const html = renderToStaticMarkup(
    <BoardPrompt actions={NOTHING} onClose={() => {}} autoFocus={false} />,
  );
  assert(!html.includes('role="dialog"'), "no setup dialog is drawn");
  assert(!html.includes("Bring your agents"), "the old dialog's title is gone");
});

Deno.test("centeredOn: a starting point lands around the middle of the view, on whole pixels", () => {
  const plan = startingPoint("plan");
  const placed = centeredOn(plan.blocks, { x: 1000.4, y: -500 });
  const left = Math.min(...placed.map((block) => block.x));
  const right = Math.max(...placed.map((block) => block.x + block.w));
  const top = Math.min(...placed.map((block) => block.y));
  const bottom = Math.max(...placed.map((block) => block.y + block.h));
  assert(Math.abs((left + right) / 2 - 1000.4) <= 1);
  assert(Math.abs((top + bottom) / 2 + 500) <= 1);
  assert(placed.every((block) => Number.isInteger(block.x) && Number.isInteger(block.y)));
  assertEquals(centeredOn([], { x: 5, y: 5 }), []);
  // Placed blocks keep their frames and sizes; only where they are changes.
  const calls = startingCalls(startingPoint("brainstorm"), () => "b000000000000", () => "c0", {
    x: 0,
    y: 0,
  });
  assertEquals(calls.length, STARTING_POINTS[4]?.blocks.length);
});

Deno.test("quick add: each button shows its tool's key on the rail, as Settings lists it", () => {
  assertEquals(quickAdds(true), [
    { label: "Note", value: "note", icon: "notepad-text", kbd: "D" },
    { label: "Sticky", value: "sticky", icon: "sticky-note", kbd: "N" },
    { label: "Frame", value: "frame", icon: "frame", kbd: "F" },
  ]);
  // Every key shown is one Settings lists for the same tool, read from the same slots.
  const listed = new Set(toolRows(RAIL_SLOTS).map((row) => row.keys));
  for (const quick of quickAdds(true)) {
    const kbd = typeof quick === "string" ? undefined : quick.kbd;
    assert(kbd !== undefined && listed.has(kbd), `${kbd} is a key the board runs`);
  }
});

Deno.test("quick add: no keys with single-key shortcuts off; a kind off the rail is left out", () => {
  for (const quick of quickAdds(false)) {
    assert(typeof quick !== "string" && quick.kbd === undefined, "no key shown");
  }
  const noSticky = RAIL_SLOTS.filter((slot) => !slot.tools.includes("sticky"));
  assertEquals(
    quickAdds(true, noSticky).map((quick) => typeof quick === "string" ? quick : quick.value),
    ["note", "frame"],
  );
  assertEquals(quickAdds(true, []), []);
});

Deno.test("prompt wheel: Ctrl, pinch, sideways and wheels over fitting text go to the board", () => {
  const tall = { scrollHeight: 400, clientHeight: 120 };
  const fits = { scrollHeight: 120, clientHeight: 120 };
  const wheel = (parts: Partial<Parameters<typeof textKeepsWheel>[0]> = {}) => ({
    ctrlKey: false,
    metaKey: false,
    deltaX: 0,
    deltaY: 100,
    ...parts,
  });
  // Only a plain, mostly vertical wheel over text taller than its field scrolls the text.
  assertEquals(textKeepsWheel(wheel(), tall), true);
  assertEquals(textKeepsWheel(wheel({ deltaY: -3, deltaX: 1 }), tall), true);
  // Ctrl+wheel and a touchpad pinch (which arrives with Ctrl) zoom the board.
  assertEquals(textKeepsWheel(wheel({ ctrlKey: true }), tall), false);
  assertEquals(textKeepsWheel(wheel({ metaKey: true }), tall), false);
  assertEquals(textKeepsWheel(wheel({ deltaX: 200, deltaY: 10 }), tall), false);
  assertEquals(textKeepsWheel(wheel({ deltaX: 0, deltaY: 0 }), tall), false);
  assertEquals(textKeepsWheel(wheel(), fits), false);
  assertEquals(textKeepsWheel(wheel(), null), false, "over the buttons");
  // Broken numbers never keep the wheel from the board.
  assertEquals(textKeepsWheel(wheel({ deltaY: Number.NaN }), tall), false);
  assertEquals(textKeepsWheel(wheel(), { scrollHeight: Number.NaN, clientHeight: 1 }), false);
});

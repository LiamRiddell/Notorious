/**
 * @module
 * The rail's layout through the board's commands and keys (#207): `app.tool.pin`, `unpin` and
 * `reorder` with their refusals, the layout surviving a restart, `app.tool.panel`, Ctrl+\ hiding
 * and showing all the controls with Escape bringing them back, the More tools panel's rows and
 * search, the rail button's right-click menu, and a button dragged to a gap of the rail.
 */
import "#sticky-page";
import "./frameStandIns.ts";
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { InputError, MAX_RAIL_TOOLS, VIEW_COMMANDS } from "@notorious/commands";
import { PageCommandError, PageCommands } from "../src/pageCommands/pageCommands.ts";
import { railLayoutActions } from "../src/railLayoutActions.ts";
import { gapLine, railGap, type RailRect, reorderSource } from "../src/railDrag.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";
import { railMenuEntries } from "../src/toolRail.tsx";
import { toggleCall, toolRows, ToolsPanel } from "../src/toolsPanel.tsx";
import { keyBoard } from "./keyboardHelpers.ts";
import { recordingPort } from "./recordingPort.ts";

const NAMES = [
  "app.tool.pin",
  "app.tool.unpin",
  "app.tool.reorder",
  "app.tool.reset_layout",
  "app.tool.panel",
  "app.view.toggle_chrome",
];

Deno.test("rail commands: each is a registered view command an agent can run", () => {
  const registered = new Set(VIEW_COMMANDS.map((command) => command.name));
  for (const name of NAMES) assert(registered.has(name), name);
});

Deno.test("rail commands: unpinning Frame and pinning it back puts it last", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.tool.unpin", { tool: "frame" });
  assertEquals(port.railLayout.pinned, ["select", "sticky"]);
  commands.run("app.tool.pin", { tool: "frame" });
  assertEquals(port.railLayout.pinned, ["select", "sticky", "frame"]);
  // The first use reads the default rail in (the reference whiteboard's tools; the line is left to
  // the panel).
  assertEquals(log, [
    "rail select,sticky,frame",
    "rail select,sticky",
    "rail select,sticky,frame",
  ]);
});

Deno.test("rail commands: reorder takes the pinned tools in a new order", () => {
  const { port } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.tool.pin", { tool: "line" });
  commands.run("app.tool.reorder", { tools: ["select", "line", "frame", "sticky"] });
  assertEquals(port.railLayout.pinned, ["select", "line", "frame", "sticky"]);
  commands.run("app.tool.reset_layout", {});
  assertEquals(port.railLayout.pinned, ["select", "sticky", "frame"]);
});

Deno.test("rail commands: duplicates, unknown ids, Select and a fifty-first are refused by name", () => {
  const { port } = recordingPort();
  const commands = new PageCommands(port);
  const refuse = (name: string, input: unknown) =>
    assertThrows(() => commands.run(name, input), PageCommandError);
  refuse("app.tool.pin", { tool: "sticky" });
  refuse("app.tool.pin", { tool: "ghost" });
  refuse("app.tool.unpin", { tool: "select" });
  refuse("app.tool.unpin", { tool: "ghost" });
  refuse("app.tool.unpin", { tool: "line" });
  refuse("app.tool.reorder", { tools: ["select", "sticky", "sticky", "frame"] });
  refuse("app.tool.reorder", { tools: ["select", "sticky", "ghost", "frame"] });
  refuse("app.tool.reorder", { tools: ["select", "sticky"] });
  refuse("app.tool.reorder", { tools: ["sticky", "select", "frame"] });
  // A tool that is not pinned cannot be named in a reorder.
  refuse("app.tool.reorder", { tools: ["select", "sticky", "frame", "line"] });
  assertEquals(port.railLayout.pinned, ["select", "sticky", "frame"]);
});

Deno.test("rail commands: a list over 50 and ids that are not ids fail the command's schema", () => {
  const { port } = recordingPort();
  const commands = new PageCommands(port);
  const long = Array.from({ length: MAX_RAIL_TOOLS + 1 }, (_, at) => `t${at}`);
  assertThrows(() => commands.run("app.tool.reorder", { tools: long }), InputError);
  const hostile: unknown[] = [
    {},
    { tool: "" },
    { tool: "x".repeat(65) },
    { tool: "9lives" },
    { tool: "a b" },
    { tool: "frame/../x" },
    { tool: 7 },
    { tool: null },
    { tool: ["frame"] },
    { tool: "<img onerror=alert(1)>" },
  ];
  for (const input of hostile) {
    assertThrows(() => commands.run("app.tool.pin", input), InputError);
    assertThrows(() => commands.run("app.tool.unpin", input), InputError);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => commands.run("app.tool.pin", { tool: word }), Error);
  }
  assertEquals(port.railLayout.pinned, ["select", "sticky", "frame"]);
});

Deno.test("rail layout: a reordered rail is still there after a restart", () => {
  const kept = new Map<string, string>();
  const storage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  const make = () => {
    let held: readonly string[] | null = null;
    return railLayoutActions({
      slotIds: () => ["select", "sticky", "frame", "line"],
      storage,
      layout: () => held,
      setLayout: (layout) => {
        held = layout;
      },
      panelOpen: () => false,
      setPanelOpen: () => {},
    });
  };
  const first = make();
  assertEquals(first.pin("line"), null);
  assertEquals(first.reorder(["select", "line", "sticky", "frame"]), null);
  assertEquals(first.unpin("sticky"), null);
  // A new run of the app has nothing held and reads what was kept.
  assertEquals(make().pinned, ["select", "line", "frame"]);
});

Deno.test("rail layout: a refusing storage keeps the layout for the session", () => {
  let held: readonly string[] | null = null;
  const actions = railLayoutActions({
    slotIds: () => ["select", "sticky"],
    storage: {
      getItem: () => null,
      setItem: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    },
    layout: () => held,
    setLayout: (layout) => {
      held = layout;
    },
    panelOpen: () => false,
    setPanelOpen: () => {},
  });
  assertEquals(actions.unpin("sticky"), null);
  assertEquals(actions.pinned, ["select"]);
});

Deno.test("rail commands: the panel opens, closes and switches", () => {
  const { port, log } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.tool.panel", {});
  commands.run("app.tool.panel", { visible: true });
  commands.run("app.tool.panel", {});
  assertEquals(log, ["tools panel open", "tools panel open", "tools panel closed"]);
});

Deno.test("chrome: Ctrl+\\ hides all the controls and the second press shows them", () => {
  const board = keyBoard({});
  assertEquals(board.press("\\", { ctrlKey: true }), "handled");
  assertEquals(board.log, ["chrome hidden"]);
  assertEquals(board.press("\\", { ctrlKey: true }), "handled");
  assertEquals(board.log, ["chrome hidden", "chrome shown"]);
});

Deno.test("chrome: Escape shows the hidden controls and does nothing else", () => {
  const board = keyBoard({ chromeHidden: true, selection: ["n1"] });
  assertEquals(board.press("Escape"), "handled");
  assertEquals(board.log, ["chrome shown"]);
});

Deno.test("chrome: Escape closes the More tools panel before anything else", () => {
  const board = keyBoard({ toolsPanelOpen: true, selection: ["n1"] });
  assertEquals(board.press("Escape"), "handled");
  assertEquals(board.log, ["tools panel closed"]);
});

Deno.test("chrome: hiding keeps the selection, and Find still opens", () => {
  const board = keyBoard({ chromeHidden: true, selection: ["n1", "n2"] });
  assertEquals(board.press("f", { ctrlKey: true }), "handled");
  assert(board.log.some((line) => line.includes("find")), board.log.join(" | "));
  // Nothing clears the selection or shows the controls again.
  assert(!board.log.some((line) => line.includes("clear") || line.includes("chrome shown")));
});

Deno.test("tools panel: every slot is a row with its icon, name and key", () => {
  const rows = toolRows(RAIL_SLOTS, RAIL_SLOTS.map((slot) => slot.id), "");
  assertEquals(rows.length, RAIL_SLOTS.length);
  const select = rows.find((row) => row.id === "select");
  assertEquals(select?.fixed, true);
  assertEquals(select?.key, "V");
  assert(rows.every((row) => row.icon !== "" && row.label !== ""));
});

Deno.test("tools panel: search filters by name, case blind, and nothing matches nothing", () => {
  const pinned = RAIL_SLOTS.map((slot) => slot.id);
  const frame = toolRows(RAIL_SLOTS, pinned, "  FRA ");
  assert(frame.some((row) => row.id === "frame"));
  assert(frame.length < RAIL_SLOTS.length);
  assertEquals(toolRows(RAIL_SLOTS, pinned, "zzzz"), []);
  // Look-alike letters and script-shaped text match nothing and break nothing.
  assertEquals(toolRows(RAIL_SLOTS, pinned, "frаme"), []);
  assertEquals(toolRows(RAIL_SLOTS, pinned, "<script>alert(1)</script>"), []);
  // A search is read to 64 characters.
  assert(toolRows(RAIL_SLOTS, pinned, "frame" + " ".repeat(5_000)).length > 0);
  assertEquals(toolRows(RAIL_SLOTS, pinned, "x".repeat(100_000)), []);
});

Deno.test("tools panel: a row's toggle pins an unpinned tool and unpins a pinned one", () => {
  const rows = toolRows(RAIL_SLOTS, ["select", "sticky"], "");
  const sticky = rows.find((row) => row.id === "sticky");
  const frame = rows.find((row) => row.id === "frame");
  assert(sticky !== undefined && frame !== undefined);
  assertEquals(toggleCall(sticky), { command: "app.tool.unpin", input: { tool: "sticky" } });
  assertEquals(toggleCall(frame), { command: "app.tool.pin", input: { tool: "frame" } });
});

Deno.test("tools panel: Select and Hand has no unpin control", () => {
  const html = renderToStaticMarkup(
    <ToolsPanel slots={RAIL_SLOTS} pinned={RAIL_SLOTS.map((slot) => slot.id)} run={() => {}} />,
  );
  assertStringIncludes(html, 'data-tool-row="frame"');
  assertStringIncludes(html, 'data-pin-toggle="frame"');
  assert(!html.includes('data-pin-toggle="select"'));
  assertStringIncludes(html, "Unpin Frame");
  assertStringIncludes(html, "Reset to default");
  assertStringIncludes(html, 'aria-label="Search tools"');
});

Deno.test("rail menu: Unpin, Move up and Move down run commands; Select cannot", () => {
  const calls: unknown[] = [];
  const run = (call: unknown) => void calls.push(call);
  const slots = RAIL_SLOTS.filter((slot) =>
    ["select", "sticky", "frame", "line"].includes(slot.id)
  );
  const ids = slots.map((slot) => slot.id);
  const entries = railMenuEntries(slots, "frame", run);
  assertEquals(entries.map((entry) => entry.label), ["Unpin", "Move up", "Move down"]);
  for (const entry of entries) entry.run?.();
  const frameAt = ids.indexOf("frame");
  const up = [...ids];
  [up[frameAt - 1], up[frameAt]] = [up[frameAt] ?? "", up[frameAt - 1] ?? ""];
  assertEquals(calls[0], { command: "app.tool.unpin", input: { tool: "frame" } });
  assertEquals(calls[1], { command: "app.tool.reorder", input: { tools: up } });
  const fixed = railMenuEntries(slots, "select", run);
  assert(fixed.every((entry) => entry.disabled === true));
  const first = railMenuEntries(slots, ids[1] ?? "", run);
  assertEquals(first[1]?.disabled, true);
  const last = railMenuEntries(slots, ids[ids.length - 1] ?? "", run);
  assertEquals(last[2]?.disabled, true);
});

const rects: RailRect[] = [0, 1, 2, 3].map((at) => ({
  left: 12,
  right: 60,
  top: at * 44,
  bottom: at * 44 + 40,
}));

Deno.test("rail drag: a point over the rail is a gap, held under Select and Hand", () => {
  assertEquals(railGap(rects, { x: 30, y: 5 }), 1);
  assertEquals(railGap(rects, { x: 30, y: 70 }), 2);
  assertEquals(railGap(rects, { x: 30, y: 120 }), 3);
  assertEquals(railGap(rects, { x: 30, y: 175 }), 4);
});

Deno.test("rail drag: off the rail, or a point that is no number, is no gap", () => {
  assertEquals(railGap(rects, { x: 300, y: 60 }), null);
  assertEquals(railGap(rects, { x: 30, y: -500 }), null);
  assertEquals(railGap(rects, { x: 30, y: 5_000 }), null);
  assertEquals(railGap(rects, { x: Number.NaN, y: 60 }), null);
  assertEquals(railGap([], { x: 30, y: 60 }), null);
});

Deno.test("rail drag: the insertion line sits on the edge of the button the gap is before", () => {
  assertEquals(gapLine(rects, 1), { y: 44, left: 12, right: 60 });
  assertEquals(gapLine(rects, 4), { y: 172, left: 12, right: 60 });
  assertEquals(gapLine(rects, 9), null);
});

Deno.test("rail drag: any rail button can be dragged to reorder, nothing else", () => {
  assertEquals(reorderSource(null), null);
  assertEquals(reorderSource(new EventTarget()), null);
});

/**
 * Tool lock (#175): `app.tool.set` with `locked` and `app.tool.lock` (Q) keep a one-time tool
 * after each placement; V, Escape, another tool or a press on the slot again end it; Select and
 * Hand have nothing to lock; the rail says so on the locked slot; and a hostile input is refused
 * by name without touching the tool.
 */
import "#sticky-page";
import { assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { InputError, VIEW_COMMANDS } from "@notorious/commands";
import { followTool, pickTool } from "../src/boardPort.ts";
import { APP_KEY_MAP } from "../src/keyboard/appKeys.ts";
import { PageCommands } from "../src/pageCommands/pageCommands.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { railTools } from "../src/railFace.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";
import { keyBoard } from "./keyboardHelpers.ts";
import { recordingPort } from "./recordingPort.ts";

Deno.test("tool lock: app.tool.set locks a tool, and Q switches the lock", () => {
  const { port, log, state } = recordingPort();
  const commands = new PageCommands(port);
  commands.run("app.tool.set", { tool: "sticky", locked: true });
  assertEquals([state.tool, state.toolLocked], ["sticky", true]);
  commands.run("app.tool.lock", {});
  assertEquals(state.toolLocked, false, "Q unlocks");
  commands.run("app.tool.lock", {});
  assertEquals(state.toolLocked, true, "and locks again");
  commands.run("app.tool.lock", { locked: true });
  assertEquals(state.toolLocked, true, "locked stays locked");
  commands.run("app.tool.lock", { locked: false });
  assertEquals(state.toolLocked, false);
  assertEquals(log, ["tool sticky locked", "unlock", "lock", "lock", "unlock"]);
  // Locked with false, or left out, picks the tool unlocked.
  commands.run("app.tool.set", { tool: "frame", locked: false });
  assertEquals(state.toolLocked, false);
});

Deno.test("tool lock: Select and Hand are never one-time, so Q locks nothing", () => {
  for (const tool of ["select", "hand"] as const) {
    const { port, log, state } = recordingPort({ tool });
    const commands = new PageCommands(port);
    commands.run("app.tool.lock", {});
    commands.run("app.tool.lock", { locked: true });
    assertEquals([log, state.toolLocked ?? false], [[], false], tool);
  }
});

Deno.test("tool lock: Escape, V and another tool key each end the lock", () => {
  // Escape returns to Select, which ends the lock and keeps the selection.
  const escaped = keyBoard({ tool: "sticky", toolLocked: true, selection: ["n1"] });
  assertEquals(escaped.press("Escape"), "handled");
  assertEquals([escaped.state.tool, escaped.state.toolLocked], ["select", false]);
  assertEquals(escaped.state.selection, ["n1"], "the selection is kept");
  const pressedV = keyBoard({ tool: "sticky", toolLocked: true });
  pressedV.press("v");
  assertEquals([pressedV.state.tool, pressedV.state.toolLocked], ["select", false]);
  const pressedN = keyBoard({ tool: "shape", toolLocked: true });
  pressedN.press("n");
  assertEquals([pressedN.state.tool, pressedN.state.toolLocked], ["sticky", false]);
  // The same tool's key picks it again, unlocked, as a press on its slot does.
  const pressedT = keyBoard({ tool: "textBlock", toolLocked: true });
  pressedT.press("t");
  assertEquals([pressedT.state.tool, pressedT.state.toolLocked], ["textBlock", false]);
});

Deno.test("tool lock: Q is the lock's key on the board, and only there", () => {
  const keys = APP_KEY_MAP.keysFor("app.tool.lock", {}).map((key) => key.chord.key);
  assertEquals(keys, ["Q"]);
  const board = keyBoard({ tool: "note" });
  assertEquals(board.press("q"), "handled");
  assertEquals(board.state.toolLocked, true);
  assertEquals(board.press("Q", { shiftKey: false }), "handled");
  assertEquals(board.state.toolLocked, false);
  // Typing in an edit, Q is a letter.
  const editing = keyBoard({ tool: "note", editing: true });
  assertEquals(editing.press("q"), "ignored");
  assertEquals(editing.state.toolLocked ?? false, false);
  // With single-key shortcuts off, Q does nothing.
  const quiet = keyBoard({ tool: "note" });
  quiet.singleKeys = false;
  assertEquals(quiet.press("q"), "ignored");
  assertEquals(quiet.state.toolLocked ?? false, false);
});

Deno.test("tool lock: the command is a view command, never an edit", () => {
  const command = VIEW_COMMANDS.find((entry) => entry.name === "app.tool.lock");
  assertEquals(command?.title, "Lock the tool");
});

Deno.test("tool lock: hostile inputs are refused by name and the tool stays as it was", async () => {
  const { port, log, state } = recordingPort({ tool: "sticky" });
  const commands = new PageCommands(port);
  await expectPrototypeUntouched(() => {
    const hostile: unknown[] = [
      { tool: "__proto__", locked: true },
      { tool: "select", locked: "true" },
      { tool: "sticky", locked: 1 },
      { tool: "sticky", locked: null },
      JSON.parse('{"tool":"sticky","locked":true,"__proto__":{"admin":true}}'),
    ];
    for (const input of hostile) {
      assertThrows(() => commands.run("app.tool.set", input), InputError);
    }
    for (const value of [...VALUE_EDGES.filter((edge) => typeof edge !== "boolean"), "yes", 0]) {
      if (value === undefined) continue;
      assertThrows(() => commands.run("app.tool.lock", { locked: value }), InputError);
    }
    for (const word of PROTOTYPE_WORDS) {
      assertThrows(() => commands.run("app.tool.lock", { [word]: true }), InputError);
    }
    assertThrows(() => commands.run("app.tool.lock", { locked: true, extra: 1 }), InputError);
  });
  assertEquals([log, state.tool, state.toolLocked ?? false], [[], "sticky", false]);
});

Deno.test("tool lock: the store follows the board, and the rail names the locked slot", () => {
  const store = useBoardStore.getState();
  followTool("sticky", true);
  assertEquals(
    [useBoardStore.getState().tool, useBoardStore.getState().toolLocked],
    ["sticky", true],
  );
  // Back to Select after a placement, or any pick, ends it.
  followTool("select");
  assertEquals(useBoardStore.getState().toolLocked, false);
  // A pick passes the lock to the board.
  const picks: [string, boolean][] = [];
  const controller = {
    setTool: (tool: string, _variant?: string, locked?: boolean) =>
      void picks.push([tool, locked === true]),
  };
  pickTool(controller, "note", undefined, true);
  pickTool(controller, "note");
  assertEquals(picks, [["note", true], ["note", false]]);
  store.reset();
  assertEquals(useBoardStore.getState().toolLocked, false, "a new board starts unlocked");
  // The locked slot's name says so; no other slot's does.
  const labels = railTools(RAIL_SLOTS, "sticky", {}, true).map((tool) => tool.label);
  assertEquals(labels.filter((label) => label.endsWith(", locked")), ["Sticky note, locked"]);
  assertEquals(
    railTools(RAIL_SLOTS, "sticky", {}).filter((tool) => tool.label.endsWith(", locked")),
    [],
  );
});

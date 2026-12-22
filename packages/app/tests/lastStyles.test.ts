/**
 * @module
 * The page's last style (#200, ADR-0195): a style set is remembered per kind, each kind keeping
 * only the fields it takes at values it allows (a sticky only its sixteen colors, a shape never
 * its outline), a null taking a field out; lines are remembered apart, and one line chosen alone
 * teaches its whole style; Reset default style forgets, Set as default keeps one line's style;
 * new lines take the style unless they name one; each board reads its own from the core, and a
 * font or color this build does not know reads as the kind's default. Undo never teaches it:
 * only the board's styles do, which an undo does not run through.
 */
import "#sticky-page";
import { assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Schema } from "@notorious/validation";
import { check } from "@notorious/validation";
import { BoardStyles } from "../src/boardStyles.ts";
import {
  DEFAULT_STYLE_RESET,
  LastStyleMemory,
  LINE_DEFAULT_SET,
  LINE_KIND,
  linesChosen,
  resetDefaultStyle,
  setDefaultLine,
  withLineStyle,
} from "../src/lastStyles.ts";
import type { CommandBridge } from "../src/myColors.ts";
import { BridgeError } from "../src/bridge.ts";

/**
 * A bridge that keeps each board's last styles as the core does, recording what it is sent.
 */
function fakeCore(): CommandBridge & { sent: string[]; kept: Map<string, object> } {
  const sent: string[] = [];
  const kept = new Map<string, Record<string, unknown>>();
  return {
    sent,
    kept,
    command: <Answer>(
      command: string,
      input: Readonly<Record<string, unknown>>,
      answer: Schema<Answer>,
    ) => {
      const board = String(input["board"]);
      const kind = String(input["kind"]);
      sent.push(`${command} ${board} ${command === "app.board.style.read" ? "" : kind}`.trim());
      const styles = { ...kept.get(board) };
      if (command === "app.board.style.remember") styles[kind] = input["style"];
      if (command === "app.board.style.forget") delete styles[kind];
      kept.set(board, styles);
      const read = check(answer, { styles });
      return read.ok ? Promise.resolve(read.value) : Promise.reject(new BridgeError("unreadable"));
    },
  };
}

Deno.test("last style: each kind keeps the fields it takes, and nulls take one out", () => {
  const memory = new LastStyleMemory(() => null, () => {});
  memory.rememberBlocks(["sticky", "note"], {
    fill: "pink",
    border: "red",
    borderWidth: 4,
    shape: "circle",
  });
  // A sticky takes pink but no border; a note takes all but the outline.
  assertEquals(memory.blockStyle("sticky"), { fill: "pink" });
  assertEquals(memory.blockStyle("note"), { fill: "pink", border: "red", borderWidth: 4 });
  // A sticky takes a custom fill too (#1800), and keeps it as its last.
  memory.rememberBlocks(["sticky"], { fill: "#1a2b3c" });
  assertEquals(memory.blockStyle("sticky"), { fill: "#1a2b3c" });
  memory.rememberBlocks(["sticky"], { fill: "pink" });
  memory.rememberBlocks(["note"], { border: null });
  assertEquals(memory.blockStyle("note"), { fill: "pink", borderWidth: 4 });
  // A kind never styled, a pen's line and a kind this build does not know take nothing.
  assertEquals(memory.blockStyle("frame"), {});
  memory.rememberBlocks(["stroke", "wormhole"], { border: "red" });
  assertEquals([memory.blockStyle("stroke"), memory.blockStyle("wormhole")], [{}, {}]);
});

Deno.test("last style: lines are kept apart, and new lines take them unless they name one", () => {
  const memory = new LastStyleMemory(() => null, () => {});
  assertEquals(memory.lineStyle(), {});
  memory.rememberLine({ stroke: "dashed", width: 4, color: "red", fill: "pink" });
  assertEquals(memory.lineStyle(), { stroke: "dashed", width: 4, color: "red" });
  memory.rememberLine({ width: null, shape: "elbowed" });
  assertEquals(memory.lineStyle(), { stroke: "dashed", color: "red", shape: "elbowed" });
  const calls = withLineStyle([
    { command: "board.connector.add", input: { id: "c1", from: "a", to: "b" } },
    { command: "board.connector.add", input: { id: "c2", from: "a", to: "b", style: {} } },
    { command: "board.block.add", input: { block: {} } },
  ], memory.lineStyle());
  assertEquals(calls[0]?.input["style"], { stroke: "dashed", color: "red", shape: "elbowed" });
  assertEquals(calls[1]?.input["style"], {});
  assertEquals(Object.hasOwn(calls[2]?.input ?? {}, "style"), false);
  // No line style: the calls as they are.
  const none: readonly [] = [];
  assertEquals(withLineStyle(none, {}), none);
});

Deno.test("last style: one line chosen alone teaches its whole style; Set as default too", () => {
  const memory = new LastStyleMemory(() => null, () => {});
  const lines = new Map([["c1", { style: { stroke: "dotted" as const } }], ["c2", {}]]);
  linesChosen(memory, ["c1", "c2"], 0, (id) => lines.get(id));
  assertEquals(memory.lineStyle(), {});
  linesChosen(memory, ["c1"], 1, (id) => lines.get(id));
  assertEquals(memory.lineStyle(), {});
  linesChosen(memory, ["c1"], 0, (id) => lines.get(id));
  assertEquals(memory.lineStyle(), { stroke: "dotted" });
  const said: string[] = [];
  const host = {
    selection: [],
    connectorSelection: ["c2"],
    block: () => undefined,
    connector: (id: string) => lines.get(id),
    memory,
    notify: (message: string) => void said.push(message),
  };
  // A line with no style of its own makes the defaults the style again.
  assertEquals(setDefaultLine(host), true);
  assertEquals([memory.lineStyle(), said], [{}, [LINE_DEFAULT_SET]]);
  assertEquals(setDefaultLine({ ...host, connectorSelection: ["c1", "c2"] }), false);
  assertEquals(setDefaultLine({ ...host, connectorSelection: ["gone"] }), false);
});

Deno.test("last style: Reset default style forgets each selected kind, lines too", () => {
  const memory = new LastStyleMemory(() => null, () => {});
  memory.rememberBlocks(["sticky", "note"], { fill: "pink" });
  memory.rememberLine({ stroke: "dashed" });
  const said: string[] = [];
  const kinds = new Map([["s1", { kind: "sticky" }], ["n1", { kind: "note" }]]);
  const host = {
    selection: ["s1"],
    connectorSelection: ["c1"],
    block: (id: string) => kinds.get(id),
    connector: () => undefined,
    memory,
    notify: (message: string) => void said.push(message),
  };
  assertEquals(resetDefaultStyle(host), true);
  assertEquals([memory.blockStyle("sticky"), memory.blockStyle("note")], [{}, { fill: "pink" }]);
  assertEquals([memory.lineStyle(), memory.remembers(LINE_KIND)], [{}, false]);
  assertEquals(said, [DEFAULT_STYLE_RESET]);
  assertEquals(resetDefaultStyle({ ...host, selection: [], connectorSelection: [] }), false);
});

Deno.test("last style: each board reads its own from the core, and changes are sent once", async () => {
  const core = fakeCore();
  const plan = new LastStyleMemory(() => core, () => {});
  await plan.load("PLAN");
  plan.rememberBlocks(["sticky"], { fill: "pink" });
  // The same style again sends nothing.
  plan.rememberBlocks(["sticky"], { fill: "pink" });
  await Promise.resolve();
  const budget = new LastStyleMemory(() => core, () => {});
  await budget.load("BUDGET");
  assertEquals(budget.blockStyle("sticky"), {});
  const again = new LastStyleMemory(() => core, () => {});
  await again.load("PLAN");
  assertEquals(again.blockStyle("sticky"), { fill: "pink" });
  again.forget("sticky");
  await Promise.resolve();
  assertEquals(core.sent, [
    "app.board.style.read PLAN",
    "app.board.style.remember PLAN sticky",
    "app.board.style.read BUDGET",
    "app.board.style.read PLAN",
    "app.board.style.forget PLAN sticky",
  ]);
});

Deno.test("hostile: unknown fonts and colors read as default; prototype names stay out", async () => {
  const core = fakeCore();
  core.kept.set("PLAN", {
    note: { fontFamily: "comic", fill: "pink", textAlign: "sideways" },
    connector: { color: "chartreuse", stroke: "dashed" },
  });
  const memory = new LastStyleMemory(() => core, () => {});
  await memory.load("PLAN");
  assertEquals(memory.blockStyle("note"), { fill: "pink" });
  assertEquals(memory.lineStyle(), { stroke: "dashed" });
  await expectPrototypeUntouched(() => {
    const odd: Record<string, unknown> = {};
    for (const word of PROTOTYPE_WORDS) odd[word] = "red";
    memory.rememberBlocks(["note", ...PROTOTYPE_WORDS], odd);
    memory.rememberLine(odd);
    for (const word of PROTOTYPE_WORDS) assertEquals(memory.blockStyle(word), {});
  });
  assertEquals(memory.blockStyle("note"), { fill: "pink" });
  // A core that cannot answer leaves every kind its own style.
  const lost = new LastStyleMemory(() => ({
    command: () => Promise.reject(new BridgeError("The core is busy")),
  }), () => {});
  await lost.load("PLAN");
  assertEquals(lost.blockStyle("note"), {});
});

Deno.test("last style: the board's styles teach it as a person restyles; undo does not", () => {
  const memory = new LastStyleMemory(() => null, () => {});
  const ran: unknown[] = [];
  const kinds = new Map([["s1", "sticky"], ["n1", "note"]]);
  const styles = new BoardStyles({
    previewStyle: () => {},
    runAction: (target) => void ran.push(target),
    block: (id) => {
      const kind = kinds.get(id);
      return kind === undefined ? undefined : {
        id,
        kind,
        x: 0,
        y: 0,
        w: 100,
        h: 100,
        title: "",
        text: "",
        parent: null,
        collapsed: false,
        style: {},
        z: "",
        locked: false,
        lockedBy: null,
      };
    },
    memory,
  });
  styles.restyle(["s1"], { fill: "pink" });
  styles.restyleLines(["c1"], { stroke: "dotted" });
  assertEquals([memory.blockStyle("sticky"), memory.lineStyle()], [{ fill: "pink" }, {
    stroke: "dotted",
  }]);
  // An undo runs board.history.undo, never through the styles: the memory stays.
  ran.push({ command: "board.history.undo", input: {} });
  assertEquals(memory.blockStyle("sticky"), { fill: "pink" });
});

Deno.test("hostile: a read that fails for a fault of the page is thrown on", async () => {
  const faulty = new LastStyleMemory(() => ({
    command: () => Promise.reject(new TypeError("a fault of the page")),
  }), () => {});
  await assertRejects(() => faulty.load("PLAN"), TypeError, "a fault of the page");
  assertEquals(faulty.blockStyle("note"), {});
});

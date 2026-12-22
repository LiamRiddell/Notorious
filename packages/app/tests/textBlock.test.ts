/**
 * @module
 * Tests for the text block in the app (#171, ADR-0079): its view (the T tool in the rail's fourth
 * place, type-to-edit, its card's width following its text), where a new one goes (its caret at
 * the point clicked, or the width a drag drew, fixed), what a handle's drag runs (a corner's
 * `board.text.scale` with the box it drew, a side's width fixing its width mode, one change each),
 * and an edit's end sending the size its card was drawn at in the edit's group.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { NUMERIC_EDGES } from "#test-kit";
import { NO_STYLE, TEXT_INSET, TEXT_LEADING } from "@notorious/model/blocks";
import { createRegistry } from "@notorious/commands";
import { EditorState } from "@codemirror/state";
import { history } from "@codemirror/commands";
import type { Point, SceneBlock } from "@notorious/canvas";
import { addBlock, type CommandCall, reshapeBlocks, scaleAnchor } from "../src/edits.ts";
import { addedRequest, addPlacement, typedRequest } from "../src/editing/entryRequests.ts";
import { EditController } from "../src/editing/editController/editController.ts";
import { type EditHost } from "../src/editing/editController/editTypes.ts";
import type { RunOutcome } from "../src/editing/sessionSender.ts";
import type { FieldUpdate } from "../src/blocks/shared/contract.ts";
import { viewOf } from "../src/blocks/registry.ts";
import { autoWidth, FOLLOWS_BLOCK, textLook } from "../src/blocks/text/look.ts";
import { drawnBlock } from "../src/kitCards/kitCard.tsx";

const registry = createRegistry();

/**
 * A text block with its defaults filled in.
 */
function text(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "t1",
    kind: "textBlock",
    x: 100,
    y: 100,
    w: 180,
    h: 42,
    title: "",
    text: "Big",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * Checks every call names a registered edit command whose input reads.
 */
function assertRunnable(calls: readonly CommandCall[]): void {
  for (const call of calls) {
    const command = registry.edit(call.command);
    assert(command !== undefined, call.command);
    command.input.read(call.input, "input");
  }
}

Deno.test("text block view: T in the rail's third place, typing on it replaces its text", () => {
  const view = viewOf("textBlock");
  assert(view !== undefined);
  assertEquals([view.tool?.key, view.tool?.railPlace, view.tool?.label], ["T", 3, "Text"]);
  assertEquals(typedRequest(text(), "a"), { field: "text", entry: "replace", seed: "a" });
  assertEquals(addedRequest("textBlock"), { field: "text", entry: "end" });
  assertEquals(view.editing?.sizesToText, true);
  assertEquals(view.editing?.textSize(text({ style: { fontSize: 48 } })), 48);
  assertEquals(view.editing?.textSize(text()), 24);
  assertEquals(view.card.autoWidth?.(text()), true);
  assertEquals(view.card.autoWidth?.(text({ style: { widthMode: "fixed" } })), false);
});

Deno.test("text block look: auto width never wraps, fixed width wraps at its box", () => {
  assert(autoWidth(text()));
  const auto = textLook(text({ style: { fontSize: 36, textAlign: "center" } }));
  assert(auto.className.includes("white-space:pre]"));
  assertEquals(auto.style.width, undefined);
  assertEquals(auto.style.fontSize, 36);
  assertEquals(auto.align, "center");
  const fixed = textLook(text({ w: 300, style: { widthMode: "fixed", textAlign: "right" } }));
  assert(fixed.className.includes("white-space:pre-wrap]"));
  assertEquals(fixed.style.width, 300);
  assertEquals(fixed.align, "end");
  // The line height Tailwind reads is the model's leading, written out.
  assert(FOLLOWS_BLOCK.includes(`line-height:${TEXT_LEADING}]`));
  // A style an agent got wrong reads as the defaults.
  const wrong = { ...text(), style: { widthMode: "stretch" } };
  const look: unknown = Reflect.apply(textLook, undefined, [wrong]);
  assertEquals(Reflect.get(Reflect.get(Object(look), "style"), "width"), undefined);
});

Deno.test("text block placement: a click puts its caret at the point, a drag its box's corner", () => {
  const clicked = addBlock(
    "textBlock",
    { x: 100, y: 100 },
    [],
    "t1",
    "",
    undefined,
    addPlacement("textBlock", true),
  );
  const input = clicked.calls[0]?.input;
  assertRunnable(clicked.calls);
  assertEquals(input, {
    block: {
      id: "t1",
      kind: "textBlock",
      x: 100 - TEXT_INSET.x,
      y: 100 - TEXT_INSET.y,
      w: 180,
      h: 42,
      title: "",
    },
  });
  const drawn = addBlock(
    "textBlock",
    { x: 0, y: 0 },
    [],
    "t2",
    "",
    undefined,
    addPlacement("textBlock", true, 300),
  );
  assertRunnable(drawn.calls);
  assertEquals(drawn.calls[0]?.input, {
    block: {
      id: "t2",
      kind: "textBlock",
      x: 0,
      y: 0,
      w: 300,
      h: 42,
      title: "",
      style: { widthMode: "fixed" },
    },
  });
  // Other kinds keep their middle at the point, and a width that is no size is left out.
  assertEquals(addPlacement("note", true), {});
  const note = addBlock("note", { x: 0, y: 0 }, [], "n1", "", undefined, { width: Number.NaN });
  assertEquals(note.calls[0]?.input, {
    block: { id: "n1", kind: "note", x: -160, y: -90, w: 320, h: 180, title: "" },
  });
});

Deno.test("text block handles: a corner scales the type and keeps the box it drew, as one change", () => {
  const calls = reshapeBlocks([{
    id: "t1",
    x: 100,
    y: 100,
    w: 360,
    h: 84,
    scale: { factor: 2, handle: "se", fromCenter: false },
  }], [text()]);
  assertRunnable(calls);
  assertEquals(calls, [
    { command: "board.text.scale", input: { id: "t1", factor: 2, anchor: "top-left" } },
    { command: "board.block.move", input: { id: "t1", x: 100, y: 100 } },
    { command: "board.block.resize", input: { id: "t1", w: 360, h: 84 } },
  ]);
  assertEquals(scaleAnchor("nw", false), "bottom-right");
  assertEquals(scaleAnchor("ne", false), "bottom-left");
  assertEquals(scaleAnchor("sw", false), "top-right");
  assertEquals(scaleAnchor("se", true), "center");
  // A factor that is no number scales nothing; the box still lands where it was drawn.
  for (const factor of NUMERIC_EDGES) {
    const broken = reshapeBlocks([{
      id: "t1",
      x: 100,
      y: 100,
      w: 300,
      h: 60,
      scale: { factor, handle: "se", fromCenter: false },
    }], [text()]);
    const scaled = broken.some((call) => call.command === "board.text.scale");
    assertEquals(scaled, Number.isFinite(factor) && factor > 0, String(factor));
  }
});

Deno.test("text block handles: a side fixes the width, once, in the same change", () => {
  const calls = reshapeBlocks([{ id: "t1", x: 100, y: 100, w: 300, h: 84, fixesWidth: true }], [
    text(),
  ]);
  assertRunnable(calls);
  assertEquals(calls, [
    { command: "board.block.style", input: { ids: ["t1"], patch: { widthMode: "fixed" } } },
    { command: "board.block.resize", input: { id: "t1", w: 300, h: 84 } },
  ]);
  const already = reshapeBlocks([{ id: "t1", x: 100, y: 100, w: 300, h: 84, fixesWidth: true }], [
    text({ style: { widthMode: "fixed" } }),
  ]);
  assertEquals(already.map((call) => call.command), ["board.block.resize"]);
});

Deno.test("text block card: a side's drag draws it at a fixed width before the board answers", () => {
  const block = text();
  const drawn = drawnBlock(block, { w: 300, h: 42 }, true, true);
  assertEquals([drawn.w, drawn.style.widthMode], [300, "fixed"]);
  assertFalse(autoWidth(drawn));
  assertEquals(drawnBlock(block, { w: 180, h: 42 }, true), block, "nothing differs");
});

/**
 * The update a field's editor hands its link when the person types `insert` at its end.
 */
function typedUpdate(before: string, insert: string): FieldUpdate {
  const state = EditorState.create({ doc: before, extensions: [history()] });
  const transaction = state.update({ changes: { from: before.length, insert } });
  const box = { left: 0, top: 0, right: 200, bottom: 20 };
  return {
    transactions: [transaction],
    state: transaction.state,
    "docChanged": true,
    selectionSet: false,
    view: {
      state: transaction.state,
      hasFocus: false,
      composing: false,
      dom: { getBoundingClientRect: () => box, isConnected: true },
      focus: () => {},
      dispatch: () => {},
      "posAtCoords": () => 0,
      requestMeasure: () => {},
    },
  };
}

/**
 * An edit controller over one text block whose card was drawn at `drawn`.
 */
function textController(drawn: { w: number; h: number } | undefined) {
  // The board answers every run at once, and the card's drawn size is `drawn`.
  const blocks = new Map([["t1", text()]]);
  const runs: { calls: readonly CommandCall[]; group: string | null }[] = [];
  const host: EditHost = {
    block: (id) => blocks.get(id),
    busy: () => false,
    lockedBy: () => undefined,
    run: (calls, group): Promise<RunOutcome> => {
      runs.push({ calls, group });
      return Promise.resolve({ ok: true, seq: runs.length });
    },
    pin: () => {},
    selection: () => ["t1"],
    select: () => {},
    focusBoard: () => {},
    say: () => {},
    later: (callback) => {
      const timer = setTimeout(callback, 0);
      return () => clearTimeout(timer);
    },
    toClient: (point: Point) => point,
    readable: () => {},
    reveal: () => {},
    listenToSurface: () => () => {},
    seq: () => runs.length,
    drawnSize: () => drawn,
  };
  const instances = { flush: () => {}, editStart: () => {}, editEnd: () => {} };
  return { controller: new EditController(host, instances), runs };
}

Deno.test("text block editing: leaving sends the drawn size in the edit's group", async () => {
  const { controller, runs } = textController({ w: 260.4, h: 42 });
  controller.enter({ item: "block", id: "t1" }, { field: "text", entry: "end" });
  const open = controller.current();
  assert(open !== null);
  open.link.changed("text", typedUpdate("Big", " idea"));
  controller.leave("escape");
  await controller.settled();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const resize = runs.find((run) => run.calls[0]?.command === "board.block.resize");
  assertEquals(resize?.calls, [{
    command: "board.block.resize",
    input: { id: "t1", w: 260, h: 42 },
  }]);
  assertEquals(resize?.group, open.session.id);
});

Deno.test("text block editing: nothing is resized when nothing was typed or the size is the same", async () => {
  for (const drawn of [{ w: 180, h: 42 }, undefined, { w: Number.NaN, h: 42 }, { w: 0, h: 0 }]) {
    const typed = textController(drawn);
    typed.controller.enter({ item: "block", id: "t1" }, { field: "text", entry: "end" });
    typed.controller.current()?.link.changed("text", typedUpdate("Big", "!"));
    typed.controller.leave("escape");
    await typed.controller.settled();
    const resized = typed.runs.some((run) => run.calls[0]?.command === "board.block.resize");
    assertFalse(resized, JSON.stringify(drawn));
  }
  const untouched = textController({ w: 300, h: 42 });
  untouched.controller.enter({ item: "block", id: "t1" }, { field: "text", entry: "end" });
  untouched.controller.leave("escape");
  await untouched.controller.settled();
  assertEquals(untouched.runs, []);
});

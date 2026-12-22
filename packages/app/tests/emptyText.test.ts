/**
 * @module
 * A text block left empty is removed as its edit ends (#172): the removal goes in the edit's
 * group, only if the board still finds it blank, and undo waits for it; a text block with
 * something visible in it is sized to its text instead; a sticky or a note left empty stays; a
 * save the board refused removes nothing.
 */
import "#sticky-page";
import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { EditorState } from "@codemirror/state";
import { history } from "@codemirror/commands";
import type { Point, SceneBlock } from "@notorious/canvas";
import type { CommandCall } from "../src/edits.ts";
import type { BlockKindView, FieldUpdate } from "../src/blocks/shared/contract.ts";
import { viewOf } from "../src/blocks/registry.ts";
import { EditController, leftEmpty } from "../src/editing/editController/editController.ts";
import { type EditHost } from "../src/editing/editController/editTypes.ts";
import type { RunOutcome } from "../src/editing/sessionSender.ts";

/**
 * A block of `kind` holding `text`.
 */
function block(id: string, kind: string, text: string): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 180,
    h: 42,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The update a field's editor hands its link when the person replaces `before` with `after`.
 */
function replaced(before: string, after: string): FieldUpdate {
  const state = EditorState.create({ doc: before, extensions: [history()] });
  const transaction = state.update({ changes: { from: 0, to: before.length, insert: after } });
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
 * An edit controller over one block, whose board answers each run with `answer` once told.
 */
function controllerOver(held: SceneBlock, refuse = false) {
  const blocks = new Map([[held.id, held]]);
  const runs: { calls: readonly CommandCall[]; group: string | null }[] = [];
  let release = () => {};
  const waiting = new Promise<void>((resolve) => release = resolve);
  const host: EditHost = {
    block: (id) => blocks.get(id),
    busy: () => false,
    lockedBy: () => undefined,
    run: async (calls, group): Promise<RunOutcome> => {
      runs.push({ calls, group });
      // The removal waits until the test lets it through, to show undo waits for it.
      if (calls[0]?.command === "board.block.remove") await waiting;
      return refuse
        ? { ok: false, code: "invalid", message: "refused" }
        : { ok: true, seq: runs.length };
    },
    pin: () => {},
    selection: () => [held.id],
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
    drawnSize: () => ({ w: 260, h: 42 }),
  };
  const instances = { flush: () => {}, editStart: () => {}, editEnd: () => {} };
  return { controller: new EditController(host, instances), runs, release };
}

/**
 * Opens an edit of the block, replaces its text with `typed` when given, and leaves with Escape.
 */
function editAndLeave(
  made: ReturnType<typeof controllerOver>,
  id: string,
  before: string,
  typed?: string,
): string {
  made.controller.enter({ item: "block", id }, { field: "text", entry: "end" });
  const open = made.controller.current();
  assert(open !== null, "the edit opened");
  if (typed !== undefined) open.link.changed("text", replaced(before, typed));
  made.controller.leave("escape");
  return open.session.id;
}

/**
 * The removals the edit sent.
 */
function removals(runs: readonly { calls: readonly CommandCall[] }[]): CommandCall[] {
  return runs.flatMap((run) => run.calls).filter((call) => call.command === "board.block.remove");
}

Deno.test("empty text: a new text block left without typing is removed in the edit's group", async () => {
  const made = controllerOver(block("t1", "textBlock", ""));
  const group = editAndLeave(made, "t1", "");
  let settled = false;
  const undoWaits = made.controller.settled().then(() => settled = true);
  await new Promise((resolve) => setTimeout(resolve, 5));
  assertFalse(settled, "undo waits for the removal");
  made.release();
  await undoWaits;
  assertEquals(removals(made.runs), [
    { command: "board.block.remove", input: { id: "t1", onlyIfBlank: true } },
  ]);
  assertEquals(made.runs.at(-1)?.group, group);
});

Deno.test("empty text: a text block cleared and left is removed, not resized", async () => {
  const made = controllerOver(block("t1", "textBlock", "Big idea"));
  made.release();
  editAndLeave(made, "t1", "Big idea", "");
  await made.controller.settled();
  assertEquals(removals(made.runs).length, 1);
  const resized = made.runs.some((run) => run.calls[0]?.command === "board.block.resize");
  assertFalse(resized);
});

Deno.test("empty text: blank-looking text counts as empty", async () => {
  for (const blank of ["   ", "\n\n", "\t \n", "\u200B\u200D", "\u3164", " \uFEFF "]) {
    const made = controllerOver(block("t1", "textBlock", "x"));
    made.release();
    editAndLeave(made, "t1", "x", blank);
    await made.controller.settled();
    assertEquals(removals(made.runs).length, 1, JSON.stringify(blank));
  }
});

Deno.test("empty text: one visible character keeps the block and sizes it", async () => {
  const made = controllerOver(block("t1", "textBlock", ""));
  made.release();
  editAndLeave(made, "t1", "", "a");
  await made.controller.settled();
  assertEquals(removals(made.runs), []);
  assert(made.runs.some((run) => run.calls[0]?.command === "board.block.resize"));
});

Deno.test("empty text: a sticky or a note left empty stays", async () => {
  for (const kind of ["sticky", "note"]) {
    const made = controllerOver(block("s1", kind, "Pack"));
    made.release();
    editAndLeave(made, "s1", "Pack", "");
    await made.controller.settled();
    assertEquals(removals(made.runs), [], kind);
  }
});

Deno.test("empty text: a save the board refused removes nothing", async () => {
  const made = controllerOver(block("t1", "textBlock", "Big"), true);
  made.release();
  editAndLeave(made, "t1", "Big", "");
  await made.controller.settled();
  assertEquals(removals(made.runs), []);
});

/**
 * A kind's view, or a failed test.
 */
function view(kind: string): BlockKindView {
  const found = viewOf(kind);
  if (found === undefined) throw new Error(`no view for ${kind}`);
  return found;
}

Deno.test("left empty: the edit's values win over what it opened with", () => {
  const text = view("textBlock");
  assertEquals(leftEmpty(text, { opened: { text: "Big" } }, { text: " " }), true);
  assertEquals(leftEmpty(text, { opened: { text: "" } }, { text: "a" }), false);
  assertEquals(leftEmpty(text, { opened: { text: "\n" } }, {}), true, "a field never changed");
  assertEquals(leftEmpty(text, { opened: {} }, {}), true, "nothing at all");
});

Deno.test("left empty: only a kind that opts in, over every field it edits", () => {
  assertEquals(leftEmpty(view("sticky"), { opened: { text: "" } }, { text: "" }), false);
  assertEquals(leftEmpty(view("note"), { opened: {} }, { title: "", text: "" }), false);
  const editing = view("textBlock").editing;
  assert(editing !== null && editing !== undefined, "a text block edits");
  const both: Pick<BlockKindView, "editing"> = {
    editing: { ...editing, fields: ["title", "text"] },
  };
  assertEquals(leftEmpty(both, { opened: { title: "Name" } }, { text: "" }), false);
  assertEquals(leftEmpty(both, { opened: { title: " " } }, { text: "" }), true);
  assertEquals(leftEmpty({ editing: null }, { opened: {} }, {}), false);
});

Deno.test("left empty: hostile: script-shaped and prototype-named text is text", () => {
  const text = view("textBlock");
  for (const value of ["<script>", "__proto__", "constructor", "\u202Eabc"]) {
    assertEquals(leftEmpty(text, { opened: {} }, { text: value }), false, value);
  }
});

/**
 * @module
 * Collapsing and expanding the selection from the page (#771, ADR-0159): Alt+C runs
 * `app.selection.toggle_collapse` by the C key on any layout, never while editing, during a
 * gesture, with nothing selected or with AltGr; the toggle expands a selection folded whole and
 * otherwise folds the open ones; Collapse and Expand name only the blocks they change; Collapse
 * all in frame folds the cards the selected frames hold and leaves out frames, locked cards and
 * hidden ones; a locked block is left out and said so; and each fold is one command for any number
 * of cards. A block whose kind does not fold (an image, a stroke, a shape: #1506) is left out of
 * Alt+C, Collapse, Expand and Collapse all in frame with a status line, and a selection of only
 * those does nothing and says why. Hostile: ids named like inherited properties, kinds named like
 * them, and 10,000 cards in one pass.
 */
import { messageText } from "../src/boardMessage.ts";
import "./tableStandIn.ts";
// The image is the images plugin's kind (ADR-0388); a stand-in does not fold as it does not.
import "./imagesStandIns.ts";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import {
  collapseCall,
  type CollapseHost,
  collapseInFrame,
  collapseSelection,
  collapsibleInFrames,
  notFoldingText,
  NOTHING_TO_COLLAPSE,
} from "../src/collapseSelection.ts";
import { translate } from "../src/language.ts";
import { lockedHint, lockedSkipped } from "../src/lockSelection.ts";
import type { CommandCall } from "../src/edits.ts";
import { keyBoard } from "./keyboardHelpers.ts";

/**
 * A block of `kind`, open and unlocked unless `options` say otherwise.
 */
function block(
  id: string,
  kind = "note",
  options: Partial<Pick<SceneBlock, "collapsed" | "locked" | "parent">> = {},
): SceneBlock {
  const locked = options.locked === true;
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 320,
    h: 240,
    title: "",
    text: "",
    parent: options.parent ?? null,
    collapsed: options.collapsed === true,
    style: NO_STYLE,
    z: "V",
    locked,
    lockedBy: locked ? { kind: "person", name: "Ana" } : null,
  };
}

/**
 * A host over `blocks` with `selection` selected, writing its runs and words to the returned logs.
 */
function host(blocks: readonly SceneBlock[], selection: readonly string[], hidden: string[] = []) {
  const runs: CommandCall[][] = [];
  const said: string[] = [];
  const byId = new Map(blocks.map((each) => [each.id, each]));
  const value: CollapseHost = {
    selection,
    blocks: () => blocks,
    block: (id) => byId.get(id),
    run: (calls) => {
      runs.push([...calls]);
      return Promise.resolve(true);
    },
    say: (message) => void said.push(messageText(message)),
    concealed: (id) => hidden.includes(id),
  };
  return { value, runs, said };
}

Deno.test("collapse keys: Alt+C toggles the selection, by the C key on any layout", () => {
  const board = keyBoard({ selection: ["n1"] });
  assertEquals(board.press("c", { altKey: true, code: "KeyC" }), "handled");
  // A Russian layout types С on the C key; Dvorak types C on the key US calls J.
  assertEquals(board.press("с", { altKey: true, code: "KeyC" }), "handled");
  assertEquals(board.press("c", { altKey: true, code: "KeyJ" }), "handled");
  assertEquals(board.log, ["collapse toggle", "collapse toggle", "collapse toggle"]);
});

Deno.test("collapse keys: nothing with nothing selected, while editing, mid-gesture, or with AltGr", () => {
  const empty = keyBoard({ selection: [] });
  const editing = keyBoard({ selection: ["n1"], editing: true });
  const dragging = keyBoard({ selection: ["n1"], busy: true });
  for (const board of [empty, editing, dragging]) board.press("c", { altKey: true, code: "KeyC" });
  const board = keyBoard({ selection: ["n1"] });
  // AltGr arrives as Ctrl and Alt with AltGraph held: typing, never a collapse.
  board.press("c", {
    ctrlKey: true,
    altKey: true,
    code: "KeyC",
    getModifierState: (key: string) => key === "AltGraph",
  });
  assertEquals([...empty.log, ...editing.log, ...dragging.log, ...board.log], []);
  // Ctrl+Alt+C without AltGr is Copy style (#127, ADR-0183), never a collapse.
  board.press("c", { ctrlKey: true, altKey: true, code: "KeyC" });
  assertEquals(board.log, ["copy style"]);
  // C alone is another key: it picks the comment tool (#208).
  board.press("c", { code: "KeyC" });
  assertEquals(board.log, ["copy style", "tool comment"]);
});

Deno.test("collapse call: the toggle expands a selection folded whole, and otherwise folds the open ones", () => {
  assertEquals(collapseCall("toggle", []), null);
  assertEquals(collapseCall("toggle", [block("a"), block("b")]), {
    command: "board.block.collapse",
    input: { ids: ["a", "b"] },
  });
  assertEquals(collapseCall("toggle", [block("a", "note", { collapsed: true }), block("b")]), {
    command: "board.block.collapse",
    input: { ids: ["b"] },
  });
  assertEquals(
    collapseCall("toggle", [
      block("a", "note", { collapsed: true }),
      block("b", "note", { collapsed: true }),
    ]),
    { command: "board.block.expand", input: { ids: ["a", "b"] } },
  );
});

Deno.test("collapse call: Collapse and Expand name only the blocks they change", () => {
  const mixed = [block("a", "note", { collapsed: true }), block("b")];
  assertEquals(collapseCall("collapse", mixed)?.input, { ids: ["b"] });
  assertEquals(collapseCall("expand", mixed)?.input, { ids: ["a"] });
  assertEquals(collapseCall("collapse", [block("a", "note", { collapsed: true })]), null);
  assertEquals(collapseCall("expand", [block("a")]), null);
  assertEquals(collapseCall("collapse", []), null);
});

Deno.test("collapse selection: one command for the whole selection, locked blocks left out and said", async () => {
  const blocks = [block("a"), block("b"), block("c", "note", { locked: true })];
  const partly = host(blocks, ["a", "b", "c"]);
  await collapseSelection(partly.value, "toggle");
  assertEquals(partly.runs, [[{ command: "board.block.collapse", input: { ids: ["a", "b"] } }]]);
  assertEquals(partly.said, [lockedSkipped()]);
  const whole = host(blocks, ["c"]);
  await collapseSelection(whole.value, "toggle");
  assertEquals(whole.runs, []);
  assertEquals(whole.said, [lockedHint()]);
  const none = host(blocks, []);
  await collapseSelection(none.value, "collapse");
  assertEquals([none.runs, none.said], [[], []]);
});

Deno.test("collapse selection: an id the scene does not hold is left out, never looked up as a property", async () => {
  await expectPrototypeUntouched(async () => {
    const attempt = host([block("a")], ["a", ...PROTOTYPE_WORDS]);
    await collapseSelection(attempt.value, "collapse");
    assertEquals(attempt.runs, [[{ command: "board.block.collapse", input: { ids: ["a"] } }]]);
  });
});

Deno.test("collapse in frame: the cards the selected frames hold, not frames, groups, locked or hidden ones", () => {
  // A frame holding open, collapsed, locked and nested cards, beside a card in another frame.
  const blocks = [
    block("f", "frame"),
    block("n1", "note", { parent: "f" }),
    block("n2", "note", { parent: "f", collapsed: true }),
    block("n3", "note", { parent: "f", locked: true }),
    block("n4", "note", { parent: "f" }),
    block("inner", "frame", { parent: "f" }),
    block("deep", "note", { parent: "inner" }),
    block("other", "note", { parent: "g" }),
    block("loose", "note"),
  ];
  const ids = (selection: string[], hidden: string[] = []) =>
    collapsibleInFrames(
      selection,
      blocks,
      (id) => blocks.find((each) => each.id === id),
      (id) => hidden.includes(id),
    ).map((each) => each.id);
  assertEquals(ids(["f"]), ["n1", "n4"]);
  assertEquals(ids(["f"], ["n4"]), ["n1"]);
  assertEquals(ids(["inner"]), ["deep"]);
  assertEquals(ids(["n1"]), [], "a card is not a frame");
  assertEquals(ids([]), []);
  assertEquals(ids(["gone", ...PROTOTYPE_WORDS]), []);
});

Deno.test("collapse in frame: one command folds them all; a frame with nothing open says so", async () => {
  const blocks = [
    block("f", "frame"),
    block("n1", "note", { parent: "f" }),
    block("n2", "table", { parent: "f" }),
    // A sticky does not fold (ADR-0189, #1507), so the frame's fold leaves it open.
    block("s1", "sticky", { parent: "f" }),
    block("empty", "frame"),
  ];
  const folding = host(blocks, ["f"]);
  await collapseInFrame(folding.value);
  assertEquals(folding.runs, [[{ command: "board.block.collapse", input: { ids: ["n1", "n2"] } }]]);
  const nothing = host(blocks, ["empty"]);
  await collapseInFrame(nothing.value);
  assertEquals([nothing.runs, nothing.said], [[], [NOTHING_TO_COLLAPSE]]);
  const none = host(blocks, []);
  await collapseInFrame(none.value);
  assertEquals(none.said, [NOTHING_TO_COLLAPSE]);
});

Deno.test("collapse selection: 10,000 cards fold as one command in one pass", async () => {
  const blocks = Array.from({ length: 10_000 }, (_, index) => block(`b${index}`));
  const everything = host(blocks, blocks.map((each) => each.id));
  const started = performance.now();
  await collapseSelection(everything.value, "toggle");
  const took = performance.now() - started;
  assertEquals(everything.runs.length, 1);
  assertEquals(everything.runs[0]?.[0]?.command, "board.block.collapse");
  const [call] = everything.runs[0] ?? [];
  assert(Array.isArray(call?.input["ids"]) && call.input["ids"].length === 10_000);
  assertFasterThan(took, 500, `took ${took} ms`);
});

Deno.test("collapse selection: blocks that do not fold are left out and said; only those do nothing and say why", async () => {
  const blocks = [block("n1"), block("i1", "image"), block("s1", "stroke"), block("i2", "image")];
  for (const mode of ["toggle", "collapse", "expand"] as const) {
    const mixed = host(blocks, ["n1", "i1", "s1"]);
    await collapseSelection(mixed.value, mode);
    const expected = mode === "expand"
      ? []
      : [[{ command: "board.block.collapse", input: { ids: ["n1"] } }]];
    assertEquals(mixed.runs, expected, mode);
    assertEquals(mixed.said, [translate("fld.skipped")], mode);
  }
  const images = host(blocks, ["i1", "i2"]);
  await collapseSelection(images.value, "toggle");
  assertEquals([images.runs, images.said], [[], ["Images do not fold"]]);
  const mixedKinds = host(blocks, ["i1", "s1"]);
  await collapseSelection(mixedKinds.value, "collapse");
  assertEquals([mixedKinds.runs, mixedKinds.said], [[], ["Those items do not fold"]]);
  // A block drawn open is never an expand of anything: nothing is named.
  const stored = host([block("i1", "image")], ["i1"]);
  await collapseSelection(stored.value, "expand");
  assertEquals(stored.runs, []);
});

Deno.test("collapse in frame: cards that do not fold are left out and said; a frame of only those says why", async () => {
  const blocks = [
    block("f", "frame"),
    block("n1", "note", { parent: "f" }),
    block("i1", "image", { parent: "f" }),
    block("only", "frame"),
    block("i2", "image", { parent: "only" }),
    block("s2", "shape", { parent: "only" }),
  ];
  const ids = (selection: string[]) =>
    collapsibleInFrames(selection, blocks, (id) => blocks.find((each) => each.id === id))
      .map((each) => each.id);
  assertEquals(ids(["f"]), ["n1"]);
  assertEquals(ids(["only"]), []);
  const partly = host(blocks, ["f"]);
  await collapseInFrame(partly.value);
  assertEquals(partly.runs, [[{ command: "board.block.collapse", input: { ids: ["n1"] } }]]);
  assertEquals(partly.said, [translate("fld.skipped")]);
  const none = host(blocks, ["only"]);
  await collapseInFrame(none.value);
  assertEquals([none.runs, none.said], [[], ["Those items do not fold"]]);
});

Deno.test("collapse selection: hostile: kinds and ids named like inherited properties never fold or throw", async () => {
  await expectPrototypeUntouched(async () => {
    const blocks = PROTOTYPE_WORDS.map((word) => block(word, word));
    const attempt = host(blocks, [...PROTOTYPE_WORDS]);
    await collapseSelection(attempt.value, "collapse");
    assertEquals(attempt.runs, []);
    assertEquals(attempt.said.length, 1);
    assertEquals(notFoldingText(blocks, 0).endsWith("do not fold"), true);
  });
});

Deno.test("collapse selection: 10,000 cards with one image among them fold as one command that leaves it out", async () => {
  const blocks = Array.from(
    { length: 10_000 },
    (_, index) => index === 5_000 ? block("pic", "image") : block(`b${index}`),
  );
  const everything = host(blocks, blocks.map((each) => each.id));
  await collapseSelection(everything.value, "collapse");
  const [call] = everything.runs[0] ?? [];
  assert(Array.isArray(call?.input["ids"]) && call.input["ids"].length === 9_999);
  assertEquals(everything.said, [translate("fld.skipped")]);
});

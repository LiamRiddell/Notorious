import "#sticky-kind";
import "./strokeStandIn.ts";
import "./tableStandIn.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { Board } from "@notorious/model";
import { MAX_OPERATION_TEXT, parseClientMessage } from "@notorious/protocol";
import { createRegistry, EDIT_COMMANDS, InputError, REQUEST_COMMANDS } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const registry = createRegistry();

/**
 * A pen stroke round a rectangle in empty space, as x, y and pressure for each point.
 */
const BOX_STROKE: number[] = [
  { x: 3000, y: 3000 },
  { x: 3200, y: 3000 },
  { x: 3200, y: 3120 },
  { x: 3000, y: 3120 },
  { x: 3000, y: 3000 },
].flatMap((from, corner, corners) => {
  const to = corners[corner + 1];
  if (to === undefined) return [];
  return Array.from({ length: 20 }, (_, step) => [
    from.x + (to.x - from.x) * step / 20,
    from.y + (to.y - from.y) * step / 20,
    0.5,
  ]).flat();
});

/**
 * A good input for each edit command.
 */
const GOOD_INPUT: Readonly<Record<string, unknown>> = {
  "board.block.add": { block: { id: "n2", kind: "note", x: 0, y: 0, w: 320, h: 120 } },
  "board.block.move": { id: "n1", x: 10, y: -20 },
  "board.block.resize": { id: "n1", w: 10, h: 20 },
  "board.block.rename": { id: "n1", title: "Trip" },
  "board.block.collapse": { ids: ["n1"] },
  "board.block.expand": { ids: ["k1"] },
  "board.block.fold": { ids: ["n1"], folded: false },
  "board.block.react": { id: "n1", emoji: "\u{1F44D}", on: true },
  "board.block.reparent": { id: "n1", parent: null },
  "board.block.remove": { id: "n1" },
  "board.block.style": { ids: ["n1"], patch: { fill: "pink", border: null } },
  "board.style.paste": { ids: ["n1", "over"], style: { fill: "pink", shape: "circle" } },
  "board.stroke.recognize": { points: BOX_STROKE },
  // A sticky 220 by 200; the sticky's own commands are the stickies plugin's (ADR-0384).
  "board.block.convert": { ids: ["s3"], kind: "note" },
  "board.text.insert": { id: "n1", at: 0, text: "JR " },
  "board.text.delete": { id: "n1", at: 0, length: 1 },
  "board.text.check": { id: "ck", line: 0 },
  "board.text.format": { id: "over", from: 0, to: 2, mark: "bold", value: true },
  "board.text.list": { id: "t1", from: 0, to: 0, list: "bullet" },
  "board.blocks.format": { ids: ["t1", "n1"], mark: "bold", value: true },
  "board.connector.add": {
    id: "c1",
    from: "n1",
    to: "n1",
    label: "self",
    fromAnchor: "right",
    toAnchor: { x: 0.5, y: 1 },
  },
  "board.connector.remove": { id: "c1" },
  "board.connectors.remove": { ids: ["c1"] },
  // A video link card, so showing it as an embed changes it.
  "board.link.convert": { ids: ["vid"], view: "embed" },
  "board.link.retarget": { block: "l1", target: "01JB8Q00000000000000000NXT" },
  "board.text.scale": { id: "t1", factor: 2, anchor: "center" },
  "board.text.replace": { find: "Big", replace: "Small" },
  "board.block.duplicate": { blocks: ["n1"], direction: "down" },
  "board.block.lock": { ids: ["n1"] },
  "board.block.unlock": { ids: ["over"] },
  "board.startview.set": { rect: { x: 0, y: 0, w: 800, h: 600 } },
  "board.startview.clear": {},
  "board.background.set": { name: "dark_gray" },
  "board.block.unlock_all": {},
  "board.block.rotate": { ids: ["s1"], rotation: 30 },
  "board.block.link": { ids: ["s1"], href: "https://example.com/" },
  "board.block.original_size": { ids: ["n1"] },
  "board.block.restack": { blocks: [{ id: "n1", z: "V9" }] },
  "board.clipboard.paste": { text: "# Plan\n\n- flights", at: { x: 100, y: 100 } },
  "board.blocks.paste": {
    fragment: {
      format: "notorious.fragment",
      vault: 3,
      version: 1,
      origin: { board: null, bounds: { x: 0, y: 0, w: 220, h: 200 } },
      blocks: [{
        id: "s1",
        kind: "sticky",
        x: 0,
        y: 0,
        w: 220,
        h: 200,
        title: "",
        text: "Hi",
        parent: null,
        collapsed: false,
        style: { fill: "pink" },
      }],
      connectors: [],
    },
    at: { x: 100, y: 100 },
  },
};

Deno.test("commands: every edit plans edits the protocol accepts", () => {
  // A duplicate plans against the block it copies, so the board holds the one the inputs name.
  const board = Board.create();
  // Folded, so unfolding it changes something.
  board.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, folded: true });
  // Collapsed, so expanding it changes something.
  board.addBlock({ id: "k1", kind: "note", x: 900, y: 0, w: 320, h: 120, collapsed: true });
  // A block over it, so bringing it to the front moves it.
  board.addBlock({ id: "over", kind: "sticky", x: 10, y: 10, w: 220, h: 200 });
  // Locked, so unlocking it changes something.
  board.setLocked("over", true, { kind: "person", name: "Ana" });
  board.addBlock({
    id: "l1",
    kind: "boardLink",
    x: 0,
    y: 300,
    w: 320,
    h: 220,
    target: "01JB8Q00000000000000000TGT",
  });
  board.addBlock({
    id: "vid",
    kind: "linkCard",
    x: 1000,
    y: 300,
    w: 320,
    h: 80,
    href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  // A note with a task line, so checking it changes something.
  board.addBlock({ id: "ck", kind: "note", x: 0, y: 900, w: 320, h: 120, text: "- [ ] Book" });
  // A text block holding text, so its whole text can be formatted.
  board.addBlock({ id: "t1", kind: "textBlock", x: 0, y: 600, w: 180, h: 42, text: "Big" });
  // A second text block, which turns, so turning and linking it change something. (Switching a
  // shape's outline is the shapes plugin's command, planned in its own tests.)
  board.addBlock({ id: "s1", kind: "textBlock", x: 400, y: 600, w: 200, h: 200 });
  // A frame showing its content and one hiding it, so hiding and showing each change something.
  board.addBlock({ id: "f1", kind: "frame", x: 0, y: 900, w: 720, h: 460 });
  board.addBlock({ id: "f2", kind: "frame", x: 0, y: 1500, w: 720, h: 460, contentHidden: true });
  // A frame larger than what it holds, so fitting it changes it.
  board.addBlock({ id: "f3", kind: "frame", x: 0, y: 2100, w: 720, h: 460 });
  board.addBlock({ id: "s3", kind: "sticky", x: 100, y: 2200, w: 220, h: 200, parent: "f3" });
  // A frame with a place in the order of frames, so organizing the frames changes something.
  board.setFrameOrder("f3", "V5");
  // Two text blocks of different widths. The image's edits and the shape's are the images and
  // shapes plugins' (ADR-0388, ADR-0385), planned with the app's composition
  // (apps/desktop/plugins/tests/imageAdd.test.ts, imageEdit.test.ts) and in the plugins' tests.
  board.addBlock({ id: "i1", kind: "textBlock", x: 0, y: 3000, w: 400, h: 300 });
  board.addBlock({ id: "i3", kind: "textBlock", x: 500, y: 3000, w: 200, h: 150 });
  // A group of two text blocks. Grouping and ungrouping are the groups plugin's (ADR-0392),
  // planned with the app's composition (apps/desktop/plugins/tests/groupPlans.test.ts).
  board.addBlock({ id: "g1", kind: "group", x: 0, y: 3000, w: 700, h: 300 });
  board.setParent("i1", "g1");
  board.setParent("i3", "g1");
  board.setTag({ id: "t1", name: "Risk", color: "red" });
  board.setBlockTag("s3", "t1", true);
  board.setLayer({ id: "notes", name: "Notes", z: "V1", hidden: false, locked: false });
  // A start view, so clearing it changes something and setting another does too.
  board.setStartView({ x: 1, y: 1, w: 10, h: 10 });
  // The connectors plugin's edits, its mind map edits among them (ADR-0393, ADR-0394), are planned with the app's composition
  // (apps/desktop/plugins/tests/connectorCommands.test.ts).
  for (const command of EDIT_COMMANDS) {
    const input = command.input.read(GOOD_INPUT[command.name], "input");
    const operations = command.plan(input, board, { board: BOARD });
    assert(operations.length > 0, command.name);
    // The planned edits are exactly what a raw `command` message may carry.
    const parsed = parseClientMessage({
      type: "command",
      id: 1,
      board: BOARD,
      operations,
      note: null,
    });
    assert(parsed.ok, `${command.name}: ${parsed.ok ? "" : parsed.message}`);
  }
  assertEquals(Object.keys(GOOD_INPUT).length, EDIT_COMMANDS.length, "an input for each edit");
});

Deno.test("commands: every request builds the protocol request it names", () => {
  const inputs: Readonly<Record<string, unknown>> = {
    "board.block.read": {},
    "board.find": { query: "budget" },
    "board.note.read": { id: "a" },
    "board.export.files": { format: "csv" },
    "board.blocks.copy": { ids: ["a"] },
    "board.style.copy": { id: "a" },
    "board.block.info": { ids: ["a"] },
    "board.lock.acquire": { blocks: ["a"] },
    "board.lock.release": { blocks: ["a"] },
    "board.lock.break": { blocks: ["a"] },
    "board.block.edit.begin": { id: "a" },
    "board.block.edit.end": { id: "a" },
    "board.history.undo": {},
    "board.history.redo": {},
  };
  for (const command of REQUEST_COMMANDS) {
    const request = command.request(command.input.read(inputs[command.name], "input"));
    const parsed = parseClientMessage({ ...request, id: 1, board: BOARD });
    assert(parsed.ok, `${command.name}: ${parsed.ok ? "" : parsed.message}`);
  }
  // A lock is held unless asked otherwise, and a read names its blocks.
  const acquire = registry.get("board.lock.acquire");
  assert(acquire?.kind === "request");
  assertEquals(acquire.request(acquire.input.read({ blocks: ["a"] }, "input")), {
    type: "lock",
    blocks: ["a"],
    kind: "held",
  });
  const read = registry.get("board.block.read");
  assert(read?.kind === "request");
  // It asks for the relationships of the blocks read and those one connector away (ADR-0320).
  assertEquals(read.request(read.input.read({ ids: ["a"] }, "input")), {
    type: "read",
    blocks: ["a"],
    relationships: {
      focus: ["a"],
      depth: 1,
      direction: "both",
      detail: "labels",
      ids: "all",
      budget: 8_000,
    },
  });
});

Deno.test("commands: editing a block begins and ends the lease on the one block named", () => {
  for (const phase of ["begin", "end"] as const) {
    const command = registry.get(`board.block.edit.${phase}`);
    assert(command?.kind === "request", phase);
    assertEquals(command.effect, "write");
    assertEquals(command.request(command.input.read({ id: "n1" }, "input")), {
      type: "edit",
      block: "n1",
      phase,
    });
    // One block, by a real id: a list, a missing id and look-alike or markup-shaped ids are refused.
    for (const bad of [{}, { id: ["n1"] }, { id: "" }, { id: "n 1" }, { id: "n1\u200b" }]) {
      assertThrows(() => command.input.read(bad, "input"), InputError, "input");
    }
    assertThrows(() => command.input.read({ id: "x".repeat(65) }, "input"), InputError, "input");
    assertThrows(() => command.input.read({ id: "n1", extra: 1 }, "input"), InputError, "input");
  }
});

Deno.test("commands: inputs at their limits are read; past them, refused by name", () => {
  const insert = registry.edit("board.text.insert");
  assert(insert !== undefined);
  const long = "x".repeat(MAX_OPERATION_TEXT);
  assertEquals(insert.input.read({ id: "n1", at: 0, text: long }, "input"), {
    id: "n1",
    at: 0,
    text: long,
  });
  assertThrows(
    () => insert.input.read({ id: "n1", at: 0, text: `${long}x` }, "input"),
    InputError,
    "input.text: must be at most",
  );
  const move = registry.edit("board.block.move");
  assert(move !== undefined);
  for (const x of [1e9 + 1, -1e9 - 1, NaN, Infinity, "1"]) {
    assertThrows(() => move.input.read({ id: "n1", x, y: 0 }, "input"), InputError, "input.x");
  }
  assertThrows(() => move.input.read({ id: "n1", x: 0, y: 0, z: 0 }, "input"), InputError, `"z"`);
  assertThrows(() => move.input.read({ id: "n1", x: 0 }, "input"), InputError, `"y"`);
});

Deno.test("commands: hostile: ids that are not plain ids, and prototype words as fields", async () => {
  const add = registry.edit("board.block.add");
  assert(add !== undefined);
  const block = (id: unknown) => ({ block: { id, kind: "note", x: 0, y: 0, w: 1, h: 1 } });
  for (const id of [...TEXT_EDGES, "a".repeat(65), "a b", "../a", "a/b", "ａ", "a​b"]) {
    assertThrows(() => add.input.read(block(id), "input"), InputError, undefined, String(id));
  }
  // Prototype words are ordinary ids on a board.
  for (const word of PROTOTYPE_WORDS.filter((word) => /^[A-Za-z0-9_-]+$/.test(word))) {
    assertEquals(add.input.read(block(word), "input"), block(word));
  }
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const hostile = JSON.parse(`{"id": "n1", "x": 0, "y": 0, ${JSON.stringify(word)}: {"a": 1}}`);
      assertThrows(
        () => registry.edit("board.block.move")?.input.read(hostile, "input"),
        InputError,
      );
    }
  });
  const kind = { block: { id: "n1", kind: "<script>", x: 0, y: 0, w: 1, h: 1 } };
  assertThrows(() => add.input.read(kind, "input"), InputError, "input.block.kind");
});

Deno.test("commands: hostile: board.block.add takes only a listed kind, by value", async () => {
  const add = registry.edit("board.block.add");
  assert(add !== undefined);
  const block = (kind: unknown) => ({ block: { id: "n1", kind, x: 0, y: 0, w: 1, h: 1 } });
  await expectPrototypeUntouched(() => {
    for (const kind of [...PROTOTYPE_WORDS, "nоte", "Note", "note ", "hologram", ""]) {
      assertThrows(
        () => add.input.read(block(kind), "input"),
        InputError,
        "must be one of note, sticky, frame, boardLink, shape, textBlock, stroke, image, group, " +
          "linkCard, stamp, table, mermaid",
        JSON.stringify(kind),
      );
    }
  });
  // Every listed kind is read as it was given, and the tool names each kind this process knows:
  // the stamp's, the shape's and the Mermaid diagram's definitions are their plugins' (ADR-0368,
  // ADR-0385, ADR-0391), not joined in a test of the commands, and the drawing's and the table's
  // are stand-ins (strokeStandIn.ts, tableStandIn.ts).
  for (const kind of ["note", "sticky", "frame", "shape", "textBlock", "stamp", "mermaid"]) {
    assertEquals(add.input.read(block(kind), "input"), block(kind));
  }
  assertEquals(
    add.description.includes(
      "a note, a sticky, a frame, a board link, a text block, a drawing, a group, a link card " +
        "or a table",
    ),
    true,
  );
});

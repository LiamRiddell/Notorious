/**
 * @module
 * The arranging plugin's commands (`@notorious/plugin-arranging`, ADR-0364) as every process's
 * registry takes them: each edit plans against a real board edits the protocol accepts, each read
 * builds a request the protocol accepts, every command is the arranging plugin's by its manifest,
 * a registry made without the plugin has none of them, and hostile input is refused by the schema
 * before any plan. Planned here, where the app's composition may reach both the plugin and the
 * model.
 * The shape is the shapes plugin's kind (ADR-0385), joined here as the app joins it in every
 * process.
 */
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { parseClientMessage } from "@notorious/protocol";
import { createRegistry, InputError } from "@notorious/commands";
import { pluginOfCommand } from "@notorious/plugins";
import { ARRANGING_COMMAND_LIST, ARRANGING_COMMANDS } from "@notorious/plugin-arranging/commands";
import { ARRANGING_PAGE } from "@notorious/plugin-arranging";
import { ALIGN_SECTION, type SelectionView } from "@notorious/app/plugin";

const BOARD = "01JB8Q00000000000000000BRD";
const registry = createRegistry([ARRANGING_COMMANDS]);

/**
 * A good input for each edit, against the board `board()` makes.
 */
const GOOD_EDITS: Readonly<Record<string, unknown>> = {
  "board.block.arrange": { blocks: ["n1"], to: "front" },
  "board.block.align": { ids: ["n1", "l1", "t1"], edge: "right" },
  "board.block.distribute": { ids: ["n1", "l1", "t1"], axis: "vertical" },
  "board.block.tidy": { ids: ["n1", "l1"], columns: 2 },
  "board.block.match_size": { ids: ["n1", "t1"], dimension: "width" },
  "board.block.layout": { ids: ["n1", "l1"], direction: "down" },
  // The note and the sticky over it overlap, so moving them apart moves the sticky.
  "board.block.separate": { ids: ["n1", "over"] },
  "board.block.flip": { ids: ["s1"], axis: "horizontal" },
};

/**
 * A good input for each read.
 */
const GOOD_READS: Readonly<Record<string, unknown>> = {
  "board.block.overlaps": {},
  "board.block.measure": { ids: ["a"], to: "b" },
};

/**
 * A board on which each good edit changes something: a note under a sticky, a board link, a text
 * block and a shape.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 });
  // A block over it, so bringing it to the front moves it.
  made.addBlock({ id: "over", kind: "sticky", x: 10, y: 10, w: 220, h: 200 });
  made.addBlock({
    id: "l1",
    kind: "boardLink",
    x: 0,
    y: 300,
    w: 320,
    h: 220,
    target: "01JB8Q00000000000000000TGT",
  });
  made.addBlock({ id: "t1", kind: "textBlock", x: 0, y: 600, w: 180, h: 42, text: "Big" });
  // A rectangle, so flipping it turns its flag over.
  made.addBlock({ id: "s1", kind: "shape", x: 400, y: 600, w: 200, h: 200 });
  return made;
}

Deno.test("arranging commands: every edit plans edits the protocol accepts", () => {
  const edits = ARRANGING_COMMAND_LIST.filter((command) => command.kind === "edit");
  for (const command of edits) {
    assert(command.kind === "edit");
    const input = command.input.read(GOOD_EDITS[command.name], "input");
    const operations = command.plan(input, board(), { board: BOARD });
    assert(operations.length > 0, command.name);
    const parsed = parseClientMessage({
      type: "command",
      id: 1,
      board: BOARD,
      operations,
      note: null,
    });
    assert(parsed.ok, `${command.name}: ${parsed.ok ? "" : parsed.message}`);
  }
  assertEquals(Object.keys(GOOD_EDITS).sort(), edits.map((command) => command.name).sort());
});

Deno.test("arranging commands: every read builds the protocol request it names", () => {
  const reads = ARRANGING_COMMAND_LIST.filter((command) => command.kind === "request");
  for (const command of reads) {
    assert(command.kind === "request");
    const request = command.request(command.input.read(GOOD_READS[command.name], "input"));
    const parsed = parseClientMessage({ ...request, id: 1, board: BOARD });
    assert(parsed.ok, `${command.name}: ${parsed.ok ? "" : parsed.message}`);
  }
  assertEquals(Object.keys(GOOD_READS).sort(), reads.map((command) => command.name).sort());
});

Deno.test("arranging commands: each is the plugin's, registered only with its package", () => {
  const bare = createRegistry();
  for (const command of ARRANGING_COMMAND_LIST) {
    assertEquals(pluginOfCommand(command.name), "arranging", command.name);
    assertEquals(bare.get(command.name), undefined, command.name);
    assert(registry.get(command.name) !== undefined, command.name);
  }
  // Each view command runs on the page through the plugin's own handler.
  const views = ARRANGING_COMMAND_LIST.filter((command) => command.kind === "view");
  assertEquals(
    views.map((command) => command.name).sort(),
    Object.keys(ARRANGING_PAGE.handlers ?? {}).sort(),
  );
  assertEquals(ARRANGING_PAGE.commands, ARRANGING_COMMANDS);
});

Deno.test("hostile: prototype names, bad edges and oversized lists are refused before a plan", () => {
  const align = registry.edit("board.block.align");
  assert(align !== undefined);
  for (const word of PROTOTYPE_WORDS) {
    assertThrows(() => align.input.read({ ids: ["n1", "l1"], edge: word }, "input"), InputError);
  }
  const ids = Array.from({ length: 10_001 }, (_, at) => `b${at}`);
  for (const name of ["board.block.align", "board.block.layout", "board.block.separate"]) {
    const command = registry.edit(name);
    assert(command !== undefined, name);
    assertThrows(
      () => command.input.read({ ids, edge: "left" }, "input"),
      InputError,
      undefined,
      name,
    );
  }
  const flip = registry.edit("board.block.flip");
  assert(flip !== undefined);
  assertThrows(() => flip.input.read({ ids: [], axis: "horizontal" }, "input"), InputError);
  assertThrows(() => flip.input.read({ ids: ["s1"], axis: "diagonal" }, "input"), InputError);
});

/**
 * A selected sticky, as the Align section's rows read it.
 */
function selected(id: string): SelectionView["blocks"][number] {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "V",
    locked: false,
    lockedBy: null,
  };
}

Deno.test("the shared Align section: every row's input is one the plugin's command reads", () => {
  const selection: SelectionView = { blocks: [selected("a"), selected("b"), selected("c")] };
  const engines = new Set<unknown>();
  let rows = 0;
  for (const control of ALIGN_SECTION.controls) {
    const choices = "choices" in control.action ? control.action.choices : [];
    for (const row of choices) {
      const command = registry.edit(row.command);
      assert(command !== undefined, row.command);
      assertEquals(pluginOfCommand(row.command), "arranging", row.id);
      for (const input of row.inputs(selection)) {
        // An agent's arguments arrive as JSON; the app's as the object the row made.
        const read: unknown = command.input.read(input, "input");
        assertEquals(command.input.read(JSON.parse(JSON.stringify(input)), "input"), read);
        assert(typeof read === "object" && read !== null, row.id);
        assertEquals(Reflect.get(read, "ids"), ["a", "b", "c"], row.id);
        if (row.command === "board.block.layout") engines.add(Reflect.get(read, "engine"));
        rows++;
      }
    }
  }
  assert(rows >= 12, `${rows} rows`);
  assert(engines.size >= 8, `${engines.size} engines`);
});

/**
 * @module
 * The connectors plugin's commands with the app's composition (#1544, ADR-0393): every edit plans,
 * on a real board, edits the protocol accepts; its read builds the request it names; the names the
 * page's shared rows run them by (`ConnectorCommand`) are exactly the plugin's own, proved at
 * compile time and at run time; and the three edits the core's own features make with stored lines
 * stay the shared packages', planned whatever the composition. Hostile: prototype words and ids
 * that are not plain ids are refused by name, and a board is unchanged by a refused plan.
 */
import "#sticky-kind";
import "../modelJoin.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Board } from "@notorious/model";
import { parseClientMessage } from "@notorious/protocol";
import { createRegistry, InputError } from "@notorious/commands";
import type { ConnectorCommand } from "@notorious/app/plugin";
import {
  CONNECTOR_COMMAND_LIST,
  type ConnectorCommandName,
  CONNECTORS_COMMANDS,
} from "@notorious/plugin-connectors/commands";

const BOARD = "01JB8Q00000000000000000BRD";
const registry = createRegistry([CONNECTORS_COMMANDS]);

/**
 * True only when the page's union and the plugin's are the same names: a name added to one and
 * not the other fails to compile.
 */
const SAME_NAMES: [ConnectorCommand] extends [ConnectorCommandName]
  ? [ConnectorCommandName] extends [ConnectorCommand] ? true : false
  : false = true;

/**
 * The page's names, listed, so the run-time check below reads them.
 */
const ROW_NAMES: readonly ConnectorCommand[] = [
  "board.connector.add_many",
  "board.block.connect_near",
  "board.block.add_connected",
  "board.connector.reconnect",
  "board.connector.style",
  "board.connector.look",
  "board.connector.label",
  "board.connector.insert_block",
  "board.connector.waypoints.set",
  "board.connector.float",
  "board.connector.reverse",
  "board.connector.check",
  "board.mindmap.add",
  "board.mindmap.read",
  "board.mindmap.child",
  "board.mindmap.sibling",
  "board.mindmap.reparent",
  "board.mindmap.promote",
  "board.mindmap.collapse",
  "board.mindmap.reorder",
  "board.mindmap.layout",
  "board.mindmap.color",
  "board.flow.read",
  "board.graph.read",
  "app.connector.set_default",
  "app.line.label",
  "app.view.connector_preview_style",
];

/**
 * A good input for each of the plugin's edits.
 */
const GOOD_INPUT: Readonly<Record<string, unknown>> = {
  "board.connector.add_many": { from: ["s1", "s3"], to: "t1" },
  "board.block.connect_near": { ids: ["over"] },
  "board.block.add_connected": { id: "n1", side: "bottom" },
  "board.connector.reconnect": { id: "c1", end: "to", block: "n1", anchor: "left" },
  "board.connector.style": { ids: ["c1"], patch: { endCap: "none", width: 4, color: "blue" } },
  "board.connector.look": { ids: ["c1"], look: "dependency" },
  "board.connector.label": { id: "c1", text: "then", position: 0.25, orientation: "aligned" },
  "board.connector.insert_block": { id: "cx", kind: "sticky" },
  "board.connector.waypoints.set": { id: "c1", points: [{ x: 10, y: 20 }, { x: 30, y: 5 }] },
  "board.connector.float": { ids: ["pinned"] },
  "board.connector.reverse": { ids: ["c1"] },
  "board.mindmap.add": { outline: ["- Topic", "  - A", "  - B"].join(String.fromCharCode(10)) },
  "board.mindmap.child": { id: "n1" },
  "board.mindmap.sibling": { id: "mapped" },
  "board.mindmap.reparent": { id: "twig", parent: "branch" },
  "board.mindmap.promote": { id: "leaf" },
  "board.mindmap.collapse": { id: "branch" },
  "board.mindmap.reorder": { id: "branch", direction: "later" },
  "board.mindmap.layout": { id: "branch", layout: "two_sided" },
  "board.mindmap.color": { id: "branch", color: "violet" },
};

/**
 * A board the inputs name: notes, stickies, a text block and a shape, a frame holding a sticky, a
 * line between two blocks and a line pinned to a side.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120 });
  made.addBlock({ id: "k1", kind: "note", x: 900, y: 0, w: 320, h: 120 });
  made.addBlock({ id: "over", kind: "sticky", x: 10, y: 130, w: 220, h: 200 });
  made.addBlock({ id: "t1", kind: "textBlock", x: 0, y: 600, w: 180, h: 42, text: "Big" });
  made.addBlock({ id: "s1", kind: "shape", x: 400, y: 600, w: 200, h: 200 });
  made.addBlock({ id: "f3", kind: "frame", x: 0, y: 2100, w: 720, h: 460 });
  made.addBlock({ id: "s3", kind: "sticky", x: 100, y: 2200, w: 220, h: 200, parent: "f3" });
  made.addConnector("c1", "n1", "s1");
  made.addConnector("cx", "n1", "s1");
  made.addConnector("pinned", "k1", "s1", "", undefined, { fromAnchor: "top" });
  // A node with a parent in a mind map, so adding a sibling to it has a parent to join (#166).
  made.addBlock({ id: "mapped", kind: "note", x: 2000, y: 0, w: 320, h: 120 });
  made.addConnector("map-line", "n1", "mapped");
  // A mind map of its own, a root and two branches, one to move under the other (#1903).
  made.addBlock({
    id: "root",
    kind: "shape",
    x: 3000,
    y: 0,
    w: 200,
    h: 100,
    text: "Launch",
    style: { shape: "round_rectangle", mapRoot: true, mapLayout: "right_tree" },
  });
  made.addBlock({ id: "branch", kind: "shape", x: 3300, y: 0, w: 200, h: 100, text: "Design" });
  made.addBlock({ id: "twig", kind: "shape", x: 3300, y: 200, w: 200, h: 100, text: "Build" });
  made.addConnector("branch-line", "root", "branch");
  made.addConnector("twig-line", "root", "twig");
  // A node a level down, to move up one (#1832).
  made.addBlock({ id: "leaf", kind: "shape", x: 3600, y: 0, w: 200, h: 100, text: "Draft" });
  made.addConnector("leaf-line", "branch", "leaf");
  made.commit();
  return made;
}

Deno.test("connector commands: the page's names are the plugin's own", () => {
  assert(SAME_NAMES);
  assertEquals(
    [...ROW_NAMES].sort(),
    CONNECTOR_COMMAND_LIST.map((command) => command.name).sort(),
  );
});

Deno.test("connector commands: every edit plans edits the protocol accepts", () => {
  const made = board();
  const edits = CONNECTOR_COMMAND_LIST.filter((command) => command.kind === "edit");
  assertEquals(Object.keys(GOOD_INPUT).sort(), edits.map((command) => command.name).sort());
  for (const { name } of edits) {
    const command = registry.edit(name);
    assert(command !== undefined, name);
    const input = command.input.read(GOOD_INPUT[name], "input");
    const operations = command.plan(input, made, { board: BOARD });
    assert(operations.length > 0, name);
    const parsed = parseClientMessage({
      type: "command",
      id: 1,
      board: BOARD,
      operations,
      note: null,
    });
    assert(parsed.ok, `${name}: ${parsed.ok ? "" : parsed.message}`);
  }
});

Deno.test("connector commands: each read builds the read it names", () => {
  const inputs: readonly (readonly [string, unknown])[] = [
    ["board.connector.check", { from: "a", to: "b" }],
    ["board.flow.read", { block: "a" }],
    ["board.graph.read", { focus: ["a"], detail: "topology", since: 3 }],
  ];
  for (const [name, input] of inputs) {
    const command = registry.get(name);
    assert(command?.kind === "request", name);
    const request = command.request(command.input.read(input, "input"));
    assert(parseClientMessage({ ...request, id: 1, board: BOARD }).ok, name);
  }
});

Deno.test("connector commands: the core keeps the edits its own features make with stored lines", () => {
  const shared = createRegistry();
  for (const kept of ["board.connector.add", "board.connector.remove", "board.connectors.remove"]) {
    assert(shared.edit(kept) !== undefined, kept);
  }
  for (const { name } of CONNECTOR_COMMAND_LIST) assertEquals(shared.get(name), undefined, name);
});

Deno.test("connector commands: hostile ids are refused by name, and nothing changes", async () => {
  const made = board();
  const before = JSON.stringify([...made.connectors().values()]);
  const style = registry.edit("board.connector.style");
  assert(style !== undefined);
  await expectPrototypeUntouched(() => {
    // A prototype word is a plain id: it reads, and plans an edit naming it as data.
    for (const word of PROTOTYPE_WORDS) {
      const input = style.input.read({ ids: [word], patch: { width: 3 } }, "input");
      assertEquals(style.plan(input, made, { board: BOARD }).map((edit) => edit.action), ["line"]);
    }
    for (const id of ["<script>", "a b", "x".repeat(65), ""]) {
      assertThrows(() => style.input.read({ ids: [id], patch: {} }, "input"), InputError, "ids");
    }
    const reverse = registry.edit("board.connector.reverse");
    assertThrows(() => reverse?.input.read({ ids: [] }, "input"), InputError);
    assertThrows(() => reverse?.input.read({ ids: ["c1", "c1"] }, "input"), InputError);
  });
  assertEquals(JSON.stringify([...made.connectors().values()]), before);
});

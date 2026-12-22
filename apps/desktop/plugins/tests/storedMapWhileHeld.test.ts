/**
 * @module
 * A stored mind map while mind maps are held back (ADR-0549), through the real commands of the
 * shipped registry: its root can be moved, resized, renamed, restyled (a patch without the mark, or
 * with it off) and deleted, an agent can edit its text and size, and a copy of the map pastes as a
 * map (the mark and layout kept), which also moves it with cut and paste. Only a new root is
 * refused: the copy a dot or `board.block.add_connected` makes is an ordinary block, never a root.
 */
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { Board } from "@notorious/model";
import { fragmentOf, plainFragmentSource } from "@notorious/model/fragment";
import { PluginHost } from "@notorious/plugins";
import { createPluginRegistry } from "@notorious/commands";
import { CONNECTORS_COMMANDS } from "@notorious/plugin-connectors/commands";
import type { BoardOperation } from "@notorious/protocol";

/**
 * The shipped registry: every plugin on, every held feature held, as a public build runs.
 */
const REGISTRY = createPluginRegistry(new PluginHost({ everyPluginOn: true }), [
  CONNECTORS_COMMANDS,
]);

/**
 * A board with a stored map: root `m` (marked, laid out as a right tree) and child `a` joined by a
 * line.
 */
function storedMap(): Board {
  const board = Board.create();
  board.addBlock({
    id: "m",
    kind: "shape",
    x: 0,
    y: 0,
    w: 160,
    h: 56,
    text: "Topic",
    style: { shape: "round_rectangle", mapRoot: true, mapLayout: "right_tree" },
  });
  board.addBlock({ id: "a", kind: "shape", x: 240, y: 0, w: 160, h: 56, text: "Child" });
  board.addConnector("m-a", "m", "a");
  board.commit();
  return board;
}

/**
 * What the shipped registry does with command `name` and `input` on `board`: the edits it plans,
 * after the registry's own refusal said none. Fails the test when it is refused or cannot plan.
 */
function planned(board: Board, name: string, input: unknown): readonly BoardOperation[] {
  const command = REGISTRY.get(name);
  assert(command?.kind === "edit", `${name} is a command of the shipped build`);
  const read = command.input.read(input, "input");
  assertEquals(REGISTRY.refusal(name, read), null, `${name} is not refused while held`);
  return command.plan(read, board, { board: null });
}

Deno.test("held, a stored root is moved, resized, renamed, restyled, edited and deleted as before", () => {
  const board = storedMap();
  const calls: [string, unknown][] = [
    ["board.block.move", { id: "m", x: 40, y: 10 }],
    ["board.block.resize", { id: "m", w: 300, h: 120 }],
    ["board.block.rename", { id: "m", title: "Renamed" }],
    ["board.block.style", { ids: ["m"], patch: { fill: "yellow" } }],
    ["board.block.style", { ids: ["m"], patch: { mapRoot: false } }],
    ["board.block.remove", { id: "m" }],
  ];
  for (const [name, input] of calls) assert(planned(board, name, input).length > 0, name);
});

Deno.test("held, a copy of a stored map pastes as a map, root mark and layout kept", () => {
  const board = storedMap();
  const source = plainFragmentSource([...board.blocks().values()], [
    ...board.connectors().values(),
  ]);
  const made = fragmentOf(source, ["m", "a"], null);
  assert(made.ok);
  const operations = planned(board, "board.blocks.paste", { fragment: made.fragment });
  const roots = operations.flatMap((operation) =>
    operation.action === "add" && operation.block.style?.["mapRoot"] === true
      ? [operation.block.style]
      : []
  );
  assertEquals(roots.length, 1, "the pasted root is still a root");
  assertEquals(roots[0]?.["mapLayout"], "right_tree");
});

Deno.test("held, a new root is refused by name and a dot's copy of a root is an ordinary block", () => {
  const root = { id: "n", kind: "shape", x: 0, y: 0, w: 160, h: 56, style: { mapRoot: true } };
  const refused = REGISTRY.refusal("board.block.add", { block: root });
  assert(refused?.includes("feature.unreleased"), "a new root is held back");
  const operations = planned(storedMap(), "board.block.add_connected", { id: "m", side: "right" });
  const added = operations.find((operation) => operation.action === "add");
  assert(added?.action === "add");
  assertEquals(added.block.style?.["mapRoot"], undefined);
  assertEquals(added.block.style?.["mapLayout"], undefined);
});

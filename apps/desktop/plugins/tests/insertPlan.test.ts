/**
 * @module
 * Putting a block into a connector (#45), its parts on their own: each label kept on its half and
 * placed along it as along the whole line, the middle between a line's ends, and the plan's edits
 * for a line between two blocks.
 */
import "#sticky-kind";
import { assertEquals, assertThrows } from "@std/assert";
import { Board } from "@notorious/model";
import { CommandError } from "@notorious/commands";
import { lineMiddle, planInsertBlock, splitLabels } from "@notorious/plugin-connectors/commands";

Deno.test("insert plan: labels stay on their halves, stretched along them; the middle goes second", () => {
  const split = splitLabels([
    { id: "a", text: "start", position: 0 },
    { id: "b", text: "early", position: 0.25 },
    { id: "c", text: "middle", position: 0.5 },
    { id: "d", text: "end", position: 1, orientation: "aligned" },
  ]);
  assertEquals(split.first, [
    { id: "a", text: "start", position: 0 },
    { id: "b", text: "early", position: 0.5 },
  ]);
  assertEquals(split.second, [
    { id: "c", text: "middle", position: 0 },
    { id: "d", text: "end", position: 1, orientation: "aligned" },
  ]);
  assertEquals(splitLabels([]), { first: [], second: [] });
});

Deno.test("insert plan: the middle between two blocks' middles, or a free end's point", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 800, y: 400, w: 200, h: 200 });
  board.addConnector("ab", "a", "b");
  board.addConnector("af", "a", { x: 100, y: 1100 });
  const line = (id: string) => {
    const found = board.connector(id);
    if (found === undefined) throw new Error(`no connector ${id}`);
    return found;
  };
  assertEquals(lineMiddle(board, line("ab")), { x: 500, y: 300 });
  assertEquals(lineMiddle(board, line("af")), { x: 100, y: 600 });
});

Deno.test("insert plan: a block in the middle, the line to it, a second from it, in that order", () => {
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 200, h: 200 });
  board.addBlock({ id: "b", kind: "sticky", x: 800, y: 0, w: 200, h: 200 });
  board.addConnector("ab", "a", "b");
  const [add, reconnect, connect] = planInsertBlock({ id: "ab", kind: "note" }, board);
  assertEquals(add?.action, "add");
  if (add?.action === "add") {
    assertEquals(add.block.kind, "note");
    assertEquals(add.block.x + add.block.w / 2, 500);
  }
  assertEquals(reconnect?.action === "reconnect" ? [reconnect.end, reconnect.anchor] : [], [
    "to",
    "auto",
  ]);
  assertEquals(connect?.action === "connect" ? connect.to : undefined, "b");
  const refused = (id: string, kind: string, code: string) =>
    assertThrows(() => planInsertBlock({ id, kind }, board), CommandError, undefined, code);
  refused("none", "sticky", "missing");
  refused("ab", "frame", "bad_block");
  refused("ab", "not a kind", "bad_block");
});

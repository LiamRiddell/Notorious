/**
 * @module
 * A board made for a person draws curved lines (ADR-0504, #1829): `createBoard` writes `curved` once
 * under the board's `lineShape`, the change is saved with the board's first files so every replica
 * reads it, and a board saved without it, as every board made before is, reads as none.
 */
import { assertEquals } from "@std/assert";
import { Board, OLD_BOARD_LINE_SHAPE, storedLineShape } from "@notorious/model";
import { MemoryStorage } from "@notorious/storage/memory";
import { createBoard, openBoard } from "../module.ts";

const REPLICA = "01JB8Q00000000000000000RPA";
const OTHER = "01JB8Q00000000000000000RPB";

Deno.test("new board line shape: a created board stores curved, and another replica reads it back", async () => {
  const storage = new MemoryStorage();
  const { id, board } = await createBoard(storage, REPLICA);
  assertEquals(storedLineShape(board), "curved");
  const reopened = await openBoard(storage, id, OTHER);
  assertEquals(storedLineShape(reopened.board), "curved");
});

Deno.test("new board line shape: a board made without it, as every earlier board is, keeps elbowed", () => {
  const earlier = Board.create();
  assertEquals(storedLineShape(earlier), null);
  assertEquals(storedLineShape(earlier) ?? OLD_BOARD_LINE_SHAPE, "elbowed");
});

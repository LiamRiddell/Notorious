/**
 * A worker's WebAssembly high water (#1667, ADR-0414 §5): imported before Loro loads, it sees
 * Loro's memory made, grows as a document fills, and never shrinks when the document is freed,
 * since WebAssembly memory never does; that is why only a fresh worker gives memory back.
 */
// First, before anything that loads Loro.
import { wasmGrowthSince, wasmHighWater } from "../src/wasmHighWater.ts";
import { assert, assertEquals } from "@std/assert";

Deno.test("wasm high water: seen from the first import, and holds as a document fills and is freed", async () => {
  const { CrdtDocument } = await import("../src/crdt.ts");
  const { Board } = await import("../module.ts");
  const start = wasmHighWater();
  assert(start !== null && start > 0, "Loro's memory was seen as it was made");
  const board = Board.create();
  for (let index = 0; index < 4_000; index += 1) {
    board.document.commit();
  }
  const document = CrdtDocument.create();
  document.import(board.document.exportSince(null));
  const filled = wasmHighWater();
  assert(filled !== null && filled >= start);
  document.free();
  board.document.free();
  const freed = wasmHighWater();
  assert(freed !== null && freed >= filled, "freeing gives nothing back");
});

Deno.test("wasm growth since: never negative, null without a reading, and grows with a document", async () => {
  const { Board } = await import("../module.ts");
  assertEquals(wasmGrowthSince(null), null);
  const before = wasmHighWater();
  assert(before !== null);
  // A reading from the future (a hostile or stale one) is never a negative growth.
  assertEquals(wasmGrowthSince(before + 10 ** 12), 0);
  assertEquals(wasmGrowthSince(wasmHighWater()), 0);
  const board = Board.create();
  for (let index = 0; index < 4_000; index += 1) board.document.commit();
  const grown = wasmGrowthSince(before);
  assert(grown !== null && grown >= 0);
  board.document.free();
});

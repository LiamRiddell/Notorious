/**
 * @module
 *
 * The layered Board (ADR-0623): the chain holds the layers in order, no layer after the state holds a `#`
 * member (a private method or field of a later layer is not installed while the state's constructor runs,
 * so a constructor that reaches one throws), and the class is made by its final layer.
 */
import { assertEquals } from "@std/assert";
import { Board } from "../src/board.ts";

/**
 * The layers after the state layers, as files under `packages/model/src`.
 */
const METHOD_LAYERS = [
  "board.ts",
  "boardLoading.ts",
  "boardEdits.ts",
  "boardLayerEdits.ts",
  "boardText.ts",
];

Deno.test("Board layers: the chain runs from the final class down to the state, in order", () => {
  const names: string[] = [];
  for (
    let layer = Board.prototype;
    layer !== Object.prototype;
    layer = Object.getPrototypeOf(layer)
  ) {
    names.push(layer.constructor.name);
  }
  assertEquals(names, [
    "Board",
    "BoardText",
    "BoardLayers",
    "BoardEdits",
    "BoardLoading",
    "BoardState",
  ]);
});

Deno.test("Board layers: no layer after the state holds a # member", async () => {
  const member = /(?:this\.#|^[ \t]+(?:async[ \t]+|get[ \t]+|set[ \t]+)*\*?#)[A-Za-z_$]/gm;
  for (const file of METHOD_LAYERS) {
    const text = await Deno.readTextFile(new URL(`../src/${file}`, import.meta.url));
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assertEquals(code.match(member) ?? [], [], `${file} holds a # member`);
  }
});

Deno.test("Board layers: a made board answers from every layer", () => {
  const board = Board.create();
  // The loading layer.
  board.addBlock({ id: "a", kind: "note", x: 10, y: 20, w: 200, h: 100 });
  // The edits layer.
  assertEquals(board.tags(), []);
  // The layers layer.
  assertEquals(board.lockedBlocks(), []);
  // The text layer.
  board.moveBlock("a", 30, 40);
  // The final layer.
  assertEquals(board.blockCount, 1);
  assertEquals(board.placeOf("a"), { x: 30, y: 40 });
});

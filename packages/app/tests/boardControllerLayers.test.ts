/**
 * @module
 *
 * The layered BoardController (ADR-0623): the chain holds the layers in order, no layer after the state holds a `#`
 * member (a private method or field of a later layer is not installed while the state's constructor runs,
 * so a constructor that reaches one throws), and the class is made by its final layer.
 */
import { assertEquals } from "@std/assert";
import { BoardController } from "../src/boardController.ts";

/**
 * The layers after the state layers, as files under `packages/app/src`.
 */
const METHOD_LAYERS = [
  "boardController.ts",
  "boardController/boardControllerParts.ts",
  "boardController/boardControllerLoading.ts",
  "boardController/boardControllerEvents.ts",
  "boardController/boardControllerEditing.ts",
  "boardController/boardControllerMenus.ts",
  "boardController/boardControllerSelection.ts",
];

Deno.test("BoardController layers: the chain runs from the final class down to the state, in order", () => {
  const names: string[] = [];
  for (
    let layer = BoardController.prototype;
    layer !== Object.prototype;
    layer = Object.getPrototypeOf(layer)
  ) {
    names.push(layer.constructor.name);
  }
  assertEquals(names, [
    "BoardController",
    "BoardControllerSelection",
    "BoardControllerMenus",
    "BoardControllerEditing",
    "BoardControllerEvents",
    "BoardControllerLoading",
    "BoardControllerParts",
    "BoardControllerState",
  ]);
});

Deno.test("BoardController layers: no layer after the state holds a # member", async () => {
  const member = /(?:this\.#|^[ \t]+(?:async[ \t]+|get[ \t]+|set[ \t]+)*\*?#)[A-Za-z_$]/gm;
  for (const file of METHOD_LAYERS) {
    const text = await Deno.readTextFile(new URL(`../src/${file}`, import.meta.url));
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assertEquals(code.match(member) ?? [], [], `${file} holds a # member`);
  }
});

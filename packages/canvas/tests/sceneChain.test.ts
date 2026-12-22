/**
 * @module
 *
 * The layered BoardScene (ADR-0623): the chain holds the layers in order, no layer after the state holds a `#`
 * member (a private method or field of a later layer is not installed while the state's constructor runs,
 * so a constructor that reaches one throws), and the class is made by its final layer.
 */
import { assertEquals } from "@std/assert";
import { BoardScene } from "../src/scene/boardScene.ts";

/**
 * The layers after the state layers, as files under `packages/canvas/src/scene`.
 */
const METHOD_LAYERS = [
  "boardScene.ts",
  "sceneLoading.ts",
  "sceneGroups.ts",
  "sceneReads.ts",
  "sceneCamera.ts",
  "sceneCulling.ts",
  "sceneConnectors.ts",
  "sceneOverlayMarks.ts",
];

Deno.test("BoardScene layers: the chain runs from the final class down to the state, in order", () => {
  const names: string[] = [];
  for (
    let layer = BoardScene.prototype;
    layer !== Object.prototype;
    layer = Object.getPrototypeOf(layer)
  ) {
    names.push(layer.constructor.name);
  }
  assertEquals(names, [
    "BoardScene",
    "BoardSceneOverlay",
    "BoardSceneConnectors",
    "BoardSceneCulling",
    "BoardSceneCamera",
    "BoardSceneReads",
    "BoardSceneGroups",
    "BoardSceneLoading",
    "BoardSceneState",
    "BoardSceneFields",
  ]);
});

Deno.test("BoardScene layers: no layer after the state holds a # member", async () => {
  const member = /(?:this\.#|^[ \t]+(?:async[ \t]+|get[ \t]+|set[ \t]+)*\*?#)[A-Za-z_$]/gm;
  for (const file of METHOD_LAYERS) {
    const text = await Deno.readTextFile(new URL(`../src/scene/${file}`, import.meta.url));
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assertEquals(code.match(member) ?? [], [], `${file} holds a # member`);
  }
});

Deno.test("BoardScene.textPending: reads whether a frame left text owed, and cannot be set from outside", () => {
  // A scene without its renderer: the getter reads only the owed flag the frame sets.
  const scene: BoardScene = Object.create(BoardScene.prototype);
  Reflect.set(scene, "textOwed", false);
  assertEquals(scene.textPending, false);
  Reflect.set(scene, "textOwed", true);
  assertEquals(scene.textPending, true);
  Reflect.set(scene, "textOwed", false);
  assertEquals(scene.textPending, false);
  // A getter alone: a write from outside is refused and the flag stays.
  assertEquals(Reflect.set(scene, "textPending", true), false);
  assertEquals(scene.textPending, false);
});

Deno.test("BoardScene.textSizeOnScreen: the body size times the zoom, and nothing for an unknown block or a size that is not a number", () => {
  const scene: BoardScene = Object.create(BoardScene.prototype);
  const sizes = new Map([["note", 14], ["empty", 0], ["bad", Number.NaN], [
    "huge",
    Number.POSITIVE_INFINITY,
  ]]);
  const sprites = new Map<string, unknown>();
  const blocks = new Map<string, unknown>();
  for (const [id, size] of sizes) {
    sprites.set(id, { bodySize: () => size });
    blocks.set(id, {});
  }
  // A sprite whose block is gone, and a block with no sprite yet.
  sprites.set("orphan", { bodySize: () => 14 });
  blocks.set("unbuilt", {});
  Reflect.set(scene, "sprites", sprites);
  Reflect.set(scene, "internalBlocks", blocks);
  Reflect.set(scene, "internalTheme", {});
  Reflect.set(scene, "internalCamera", { x: 0, y: 0, zoom: 0.25 });
  assertEquals(scene.textSizeOnScreen("note"), 3.5);
  for (const id of ["empty", "bad", "huge", "orphan", "unbuilt", "missing", "__proto__"]) {
    assertEquals(scene.textSizeOnScreen(id), undefined, id);
  }
  Reflect.set(scene, "internalCamera", { x: 0, y: 0, zoom: Number.NaN });
  assertEquals(scene.textSizeOnScreen("note"), undefined);
});

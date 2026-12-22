/**
 * @module
 *
 * The layered AppCore (ADR-0623): the chain holds the layers in order, no layer after the state holds a `#`
 * member (a private method or field of a later layer is not installed while the state's constructor runs,
 * so a constructor that reaches one throws), and the class is made by its final layer.
 */
import { assertEquals } from "@std/assert";
import { AppCore } from "../src/appCore.ts";

/**
 * The layers after the state layers, as files under `packages/core/src`.
 */
const METHOD_LAYERS = [
  "appCore.ts",
  "appCoreWindows.ts",
  "appCoreDialogs.ts",
  "appCoreSettings.ts",
  "appCoreVaults.ts",
  "appCoreSessions.ts",
  "appCoreTree.ts",
  "appCoreExports.ts",
  "appCoreAgents.ts",
  "appCoreBoards.ts",
];

Deno.test("AppCore layers: the chain runs from the final class down to the state, in order", () => {
  const names: string[] = [];
  for (
    let layer = AppCore.prototype;
    layer !== Object.prototype;
    layer = Object.getPrototypeOf(layer)
  ) {
    names.push(layer.constructor.name);
  }
  assertEquals(names, [
    "AppCore",
    "AppCoreBoards",
    "AppCoreAgents",
    "AppCoreExports",
    "AppCoreTree",
    "AppCoreSessions",
    "AppCoreVaults",
    "AppCoreSettings",
    "AppCoreDialogs",
    "AppCoreWindows",
    "AppCoreState",
  ]);
});

Deno.test("AppCore layers: no layer after the state holds a # member", async () => {
  const member = /(?:this\.#|^[ \t]+(?:async[ \t]+|get[ \t]+|set[ \t]+)*\*?#)[A-Za-z_$]/gm;
  for (const file of METHOD_LAYERS) {
    const text = await Deno.readTextFile(new URL(`../src/${file}`, import.meta.url));
    const code = text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assertEquals(code.match(member) ?? [], [], `${file} holds a # member`);
  }
});

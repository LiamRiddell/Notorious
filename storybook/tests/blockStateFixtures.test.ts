import { assert, assertEquals } from "@std/assert";
import { MAX_SHAPE_TEXT } from "@notorious/plugin-shapes/model";
import { imageFailuresBoard } from "../harness/imageFixtures.ts";
import { longShapeText, longShapeTextBoard } from "../harness/shapeTextFixture.ts";
import { PAGE_PLUGINS } from "../../packages/app/src/pagePlugins.ts";
import { turnPluginOff } from "../harness/pluginOff.ts";

Deno.test("block state fixtures: the long text is one short of the most a shape holds", () => {
  const text = longShapeText();
  assertEquals(text.length, MAX_SHAPE_TEXT - 1);
  // Plain words, so no word is broken by the cut except the last.
  assert(!/[<>]/.test(text));
  assertEquals(longShapeTextBoard().blocks[0]?.text, text);
});

Deno.test("block state fixtures: the long shape is one default shape at a known size", () => {
  const [block, ...others] = longShapeTextBoard().blocks;
  assertEquals(others.length, 0);
  assertEquals([block?.kind, block?.w, block?.h], ["shape", 320, 240]);
});

Deno.test("block state fixtures: the failure board holds one image for each failure, both wide", () => {
  const board = imageFailuresBoard();
  assertEquals(board.blocks.map((block) => block.id), ["image-not-loaded", "image-not-decoded"]);
  for (const block of board.blocks) assertEquals(block.w, 320);
  assertEquals(board.blocks.map((block) => block.image?.asset.slice(0, 2)), ["d4", "e5"]);
});

Deno.test("block state fixtures: turnPluginOff turns a plugin off and the restore turns it back", () => {
  assertEquals(PAGE_PLUGINS.isEnabled("shapes"), true);
  const restore = turnPluginOff(PAGE_PLUGINS, "shapes");
  try {
    assertEquals(PAGE_PLUGINS.isEnabled("shapes"), false);
  } finally {
    restore();
  }
  assertEquals(PAGE_PLUGINS.isEnabled("shapes"), true);
  // A second restore is harmless and does not turn it on over a later change.
  PAGE_PLUGINS.set("shapes", false);
  restore();
  assertEquals(PAGE_PLUGINS.isEnabled("shapes"), false);
  PAGE_PLUGINS.set("shapes", true);
});

Deno.test("block state fixtures: turnPluginOff leaves a plugin that was already off off", () => {
  PAGE_PLUGINS.set("shapes", false);
  try {
    turnPluginOff(PAGE_PLUGINS, "shapes")();
    assertEquals(PAGE_PLUGINS.isEnabled("shapes"), false);
  } finally {
    PAGE_PLUGINS.set("shapes", true);
  }
});

Deno.test("block state fixtures: turnPluginOff refuses an unknown or hostile id and no id", () => {
  for (const id of ["nope", "__proto__", "constructor", "", "shapes ", undefined]) {
    const restore = turnPluginOff(PAGE_PLUGINS, id);
    restore();
    assertEquals(PAGE_PLUGINS.isEnabled("shapes"), true);
  }
  assertEquals(PAGE_PLUGINS.isEnabled("__proto__"), false);
});

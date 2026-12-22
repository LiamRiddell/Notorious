/**
 * @module
 * The frames' features the alpha holds back (ADR-0421, fiveStars 30), on the page: with the core's
 * snapshot holding them, Organize frames and Fold everything in a frame are absent from the page's
 * registry, so the palette, the keys and the shortcuts sheet offer neither, while the frames'
 * other commands stay. A snapshot that holds nothing (the developer switch) brings both back.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { commandIsShown } from "../src/blocks/pluginRows.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";

/**
 * The frames' features held until 0.47.0, and their commands. The three the MVP hide pass holds
 * for later (Clip contents, Fit to contents) have their own test, `featureHoldFrames.test.tsx`.
 */
const HELD = FEATURES.filter((feature) =>
  feature.plugin === "frames" && feature.returnsIn === "0.47.0"
);
const COMMANDS = HELD.flatMap((feature) => feature.commands);

/**
 * Runs `body` with every plugin on and every feature held back, as the shipped core says.
 */
function withHeld(body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: FEATURES.map((feature) => feature.id) },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

Deno.test("the frames hold Organize frames and Fold everything in a frame until 0.47.0", () => {
  assertEquals(HELD.map((feature) => feature.id), ["frames.organize", "frames.collapseInFrame"]);
  for (const feature of HELD) assertEquals(feature.returnsIn, "0.47.0");
  assertEquals(COMMANDS, ["board.frame.organize", "app.selection.collapse_in_frame"]);
});

Deno.test("held, neither command is registered or shown, and the frames' others stay", () => {
  for (const name of COMMANDS) assert(PAGE_REGISTRY.get(name) !== undefined, `${name} while open`);
  withHeld(() => {
    for (const name of COMMANDS) {
      assertEquals(PAGE_REGISTRY.get(name), undefined, name);
      assertFalse(commandIsShown(name), name);
    }
    assert(PAGE_REGISTRY.get("app.selection.frame") !== undefined, "Create frame stays");
    assert(commandIsShown("board.frame.reorder"), "the frames panel's reorder stays");
  });
  for (const name of COMMANDS) assert(PAGE_REGISTRY.get(name) !== undefined, `${name} again`);
});

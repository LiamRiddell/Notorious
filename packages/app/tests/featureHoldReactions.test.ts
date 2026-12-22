/**
 * @module
 * Reactions held back for the alpha (ADR-0421, the owner's alpha list), on the page: with the
 * core's snapshot holding `presence.reactions`, `board.block.react`, the floating emoji and the
 * emoji picker are not offered, so the toolbar's React, the menu's React and their keys go with
 * them, while cursor chat stays. The developer switch brings every one back.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { FEATURES, PLUGIN_IDS } from "@notorious/plugins";
import { applyPagePlugins, pageFeatureIsOn, REACTIONS_FEATURE } from "../src/pagePlugins.ts";
import { commandIsShown, shownRows } from "../src/blocks/pluginRows.ts";
import { reactionMenuRow } from "../src/blocks/reactionSection.ts";

/**
 * A sticky with no reaction yet.
 */
const STICKY: SceneBlock = {
  id: "s1",
  kind: "sticky",
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
};

/**
 * Runs `body` with every plugin on and reactions held back, then puts the page back.
 */
function withHeld(body: () => void): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: [REACTIONS_FEATURE] },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * The reaction commands the feature holds.
 */
const COMMANDS = ["board.block.react", "app.view.float_emoji", "app.view.emoji_picker"];

Deno.test("reactions are the presence plugin's held feature, returning in 0.56.0", () => {
  const feature = FEATURES.find((one) => one.id === REACTIONS_FEATURE);
  assertEquals(feature?.plugin, "presence");
  assertEquals(feature?.returnsIn, "0.56.0");
  assertEquals(feature?.commands, COMMANDS);
});

Deno.test("held, the reaction commands and the menu's React go, and cursor chat stays", () => {
  const row = reactionMenuRow([STICKY], { kind: "person", name: "Ana" });
  assertEquals(shownRows([row]).length, 1, "offered while open");
  withHeld(() => {
    for (const name of COMMANDS) assertFalse(commandIsShown(name), name);
    assertFalse(pageFeatureIsOn(REACTIONS_FEATURE));
    assertEquals(shownRows([row]), []);
    assert(commandIsShown("app.view.say"), "cursor chat is not a reaction");
  });
  for (const name of COMMANDS) assert(commandIsShown(name), `${name} again`);
});

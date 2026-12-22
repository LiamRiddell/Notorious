/**
 * The rail's number keys beside the floating emoji's (fiveStars 02, #1922): with reactions on,
 * the emoji keep 1 to 8 and the rail has 9; with reactions held, as they are in the alpha until
 * 0.56.0, their commands leave the registry and 1 to 9 are all the rail's, the key map following
 * at once; once reactions return the digits go back to the emoji, and no chord is ever bound twice.
 */
import { assert, assertEquals } from "@std/assert";
import { PLUGIN_IDS } from "@notorious/plugins";
import { chordLabel } from "@notorious/commands";
import { APP_KEY_MAP, railNumberBindings } from "../src/keyboard/appKeys.ts";
import { applyPagePlugins, REACTIONS_FEATURE } from "../src/pagePlugins.ts";
// The presence plugin's keyed commands, as stand-ins (ADR-0373).
import "./presenceStandIns.ts";

/**
 * The digits the board binds to `command`, in order.
 */
function digitsOf(command: string): string[] {
  return APP_KEY_MAP.keysFor(command).map((bound) => chordLabel(bound.chord));
}

/**
 * Whether no chord is bound twice in a scope.
 */
function eachChordOnce(): boolean {
  const seen = new Set<string>();
  for (const bound of APP_KEY_MAP.all()) {
    for (const scope of bound.scopes) {
      const id = `${scope} ${chordLabel(bound.chord)}`;
      if (seen.has(id)) return false;
      seen.add(id);
    }
  }
  return true;
}

Deno.test("rail numbers: with reactions on, the emoji keep 1 to 8 and the rail has 9", () => {
  assertEquals(digitsOf("app.view.float_emoji"), ["1", "2", "3", "4", "5", "6", "7", "8"]);
  assertEquals(digitsOf("app.tool.slot"), ["9"]);
  assertEquals(railNumberBindings().map(({ binding }) => binding.keys), ["9"]);
  assert(eachChordOnce());
});

Deno.test("rail numbers: with reactions held, 1 to 9 are the rail's, and they go back after", () => {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: [REACTIONS_FEATURE] },
  });
  try {
    assertEquals(digitsOf("app.tool.slot"), ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
    assertEquals(digitsOf("app.view.float_emoji"), [], "held, the emoji have no keys");
    assertEquals(APP_KEY_MAP.keysFor("app.tool.slot", { place: 3 }).length, 1);
    assert(eachChordOnce());
  } finally {
    applyPagePlugins(undefined);
  }
  assertEquals(digitsOf("app.view.float_emoji").length, 8, "back with reactions");
  assertEquals(digitsOf("app.tool.slot"), ["9"]);
  assert(eachChordOnce());
});

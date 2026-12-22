/**
 * @module
 * Mind maps held back for quality (ADR-0549, ADR-0421), on the page: with the core's snapshot
 * holding the feature, none of the commands that add, grow, move, collapse or color a map is
 * registered or shown, the Mind map starting point and built-in template are not offered, and
 * `board.mindmap.read` stays. A snapshot that holds nothing (the developer switch) brings every
 * one back. Hostile names open nothing and hold nothing.
 */
import "#every-plugin-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import {
  featureOf,
  featureOfCommand,
  FEATURES,
  isFeatureUnreleased,
  PLUGIN_IDS,
} from "@notorious/plugins";
import { mapNodesAreDrawn } from "@notorious/canvas";
import { applyPagePlugins, MIND_MAPS_FEATURE } from "../src/pagePlugins.ts";
import { commandIsShown } from "../src/blocks/pluginRows.ts";
import { PAGE_REGISTRY } from "../src/pageCommands/pageCommands.ts";
import { shownStartingPoints } from "../src/startingPoints.ts";
import { builtInShown } from "../src/templateList.ts";

/**
 * The mind map feature's row.
 */
const ROW = FEATURES.find((feature) => feature.id === MIND_MAPS_FEATURE);

/**
 * The commands the row holds back.
 */
const COMMANDS = ROW?.commands ?? [];

/**
 * Runs `body` with every plugin on and every feature held back, as the shipped core says.
 */
function withHeld(
  body: () => void,
  held: readonly string[] = FEATURES.map((each) => each.id),
): void {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: [],
    features: { unreleased: [...held] },
  });
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

Deno.test("the connectors hold mind maps, with every command that writes a map and not the read", () => {
  assert(ROW !== undefined, "the row is in the table");
  assertEquals(ROW.plugin, "connectors");
  assertEquals(ROW.returnsIn, "later");
  assertEquals(COMMANDS.length, 9);
  assertFalse(COMMANDS.includes("board.mindmap.read"), "reading what is stored stays");
  assert(isFeatureUnreleased(MIND_MAPS_FEATURE));
});

Deno.test("held, no command that writes a map is registered or shown, and the read stays", () => {
  for (const name of COMMANDS) assert(PAGE_REGISTRY.get(name) !== undefined, `${name} while open`);
  withHeld(() => {
    for (const name of COMMANDS) {
      assertEquals(PAGE_REGISTRY.get(name), undefined, name);
      assertFalse(commandIsShown(name), name);
    }
    assert(PAGE_REGISTRY.get("board.mindmap.read") !== undefined, "the read stays for agents");
    assert(PAGE_REGISTRY.get("board.block.add_connected") !== undefined, "connected blocks stay");
  });
  for (const name of COMMANDS) assert(PAGE_REGISTRY.get(name) !== undefined, `${name} again`);
});

Deno.test("held, the Mind map starting point and built-in template are not offered, and the rest are", () => {
  const points = shownStartingPoints().map((point) => point.id);
  const templates = builtInShown().map((template) => template.id);
  assert(points.includes("mind-map"), "offered while open");
  assert(templates.includes("builtin-mind-map"), "offered while open");
  // Only mind maps held: the examples (ADR-0564) are open, so the others stay.
  withHeld(() => {
    assertEquals(
      shownStartingPoints().map((point) => point.id),
      points.filter((id) => id !== "mind-map"),
    );
    assertEquals(
      builtInShown().map((template) => template.id),
      templates.filter((id) => id !== "builtin-mind-map"),
    );
  }, [MIND_MAPS_FEATURE]);
  assertEquals(shownStartingPoints().map((point) => point.id), points, "opened again");
});

Deno.test("hostile: only the table's own names are held, never a look-alike, a prototype word or a value", () => {
  const lookAlike = `board.mindm${String.fromCodePoint(0x430)}p.add`;
  for (
    const odd of ["__proto__", "constructor", "toString", "", " ", lookAlike, "Board.mindmap.add"]
  ) {
    assertEquals(featureOfCommand(odd), undefined, odd);
    assertEquals(featureOf(odd), undefined, odd);
  }
  for (const odd of [null, undefined, 7, {}, [], true]) {
    assertEquals(featureOfCommand(odd), undefined);
    assertFalse(isFeatureUnreleased(odd));
  }
  // The tool's own name finds the same feature as the command's.
  assertEquals(featureOfCommand("board_mindmap_add")?.id, MIND_MAPS_FEATURE);
  assertEquals(
    featureOfCommand("board.mindmap.add ")?.id,
    undefined,
    "a trailing space is no name",
  );
});

Deno.test("held, a stored map's nodes are not drawn as map nodes, so no plus circle is a dead control", () => {
  assert(mapNodesAreDrawn(), "drawn as map nodes by default");
  withHeld(() => assertFalse(mapNodesAreDrawn(), "ordinary blocks with dots while held"));
  assert(mapNodesAreDrawn(), "back with the switch");
});

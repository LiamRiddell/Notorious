/**
 * @module
 * A plugin's own migrations (#1543, ADR-0358): they run only for a plugin that is on, a plugin
 * that is off keeps its data exactly as stored and migrates when it is turned on, a version from a
 * newer build, a missing step and a step that throws leave the board alone and are named, and no
 * hostile version is read as a number.
 */
import { assert, assertEquals } from "@std/assert";
import { LoroMap } from "loro-crdt";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { PluginId } from "@notorious/plugins";
import { Board, migratePlugins, type PluginStep, pluginSteps, pluginVersionOf } from "../module.ts";
import { loroOf } from "../src/crdt.ts";

/**
 * A board with one note, committed.
 */
function board(): Board {
  const made = Board.create();
  made.addBlock({ id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 180, text: "a" });
  made.commit("a note");
  return made;
}

/**
 * Steps that take the tables plugin from 1 to 3, each adding a field to every block.
 */
const TABLE_STEPS: readonly PluginStep[] = [1, 2].map((from): PluginStep => ({
  plugin: "tables",
  from,
  describe: `tables ${from} to ${from + 1}`,
  migrate: (view) => {
    for (const block of view.items("blocks")) block.setDefault(`tables.step${from}`, true);
  },
}));

const TARGET_THREE = new Map<PluginId, number>([["tables", 3]]);
const TABLES_ON = new Set(["tables"]);

/**
 * The block's map as plain data.
 */
function stored(board: Board): Record<string, unknown> {
  const map = loroOf(board.document).getMap("blocks").get("n1");
  assert(map instanceof LoroMap);
  return Object.fromEntries(Object.entries(map.toJSON()));
}

Deno.test("no plugin has a step yet, and every plugin's data is at version 1", () => {
  assertEquals(pluginSteps().length, 0);
  const made = board();
  const before = made.document.exportCanonicalSnapshot();
  const everyId = new Set(["notes", "links", "tables", "shapes", "frames"]);
  assertEquals(migratePlugins(made.document, everyId), { migrated: [], left: [] });
  assertEquals(made.document.exportCanonicalSnapshot(), before, "nothing was written");
});

Deno.test("an enabled plugin runs its steps in order, writes its version last and commits once", () => {
  const made = board();
  const changes = made.document.changeCount();
  const result = migratePlugins(made.document, TABLES_ON, {
    steps: TABLE_STEPS,
    targets: TARGET_THREE,
  });
  assertEquals(result.migrated, [{ plugin: "tables", from: 1, to: 3 }]);
  assertEquals(pluginVersionOf(made.document, "tables"), 3);
  assertEquals(stored(made)["tables.step1"], true);
  assertEquals(stored(made)["tables.step2"], true);
  assert(made.document.changeCount() > changes);
});

Deno.test("a plugin that is off keeps its data exactly as stored, and migrates when it is turned on", () => {
  const made = board();
  const before = made.document.exportCanonicalSnapshot();
  const off = migratePlugins(made.document, new Set(), {
    steps: TABLE_STEPS,
    targets: TARGET_THREE,
  });
  assertEquals(off, { migrated: [], left: [] });
  assertEquals(made.document.exportCanonicalSnapshot(), before, "the bytes are the same");
  assertEquals(pluginVersionOf(made.document, "tables"), 1);
  const on = migratePlugins(made.document, TABLES_ON, {
    steps: TABLE_STEPS,
    targets: TARGET_THREE,
  });
  assertEquals(on.migrated.length, 1);
});

Deno.test("a second run writes nothing", () => {
  const made = board();
  const options = { steps: TABLE_STEPS, targets: TARGET_THREE };
  migratePlugins(made.document, TABLES_ON, options);
  const after = made.document.exportCanonicalSnapshot();
  assertEquals(migratePlugins(made.document, TABLES_ON, options), { migrated: [], left: [] });
  assertEquals(made.document.exportCanonicalSnapshot(), after);
});

Deno.test("a version from a newer build is left alone and named", () => {
  const made = board();
  loroOf(made.document).getMap("meta").set("plugin.tables.v.9", true);
  made.commit("plugin.tables:8->9");
  const before = made.document.exportCanonicalSnapshot();
  const result = migratePlugins(made.document, TABLES_ON, {
    steps: TABLE_STEPS,
    targets: TARGET_THREE,
  });
  assertEquals(result.left, [{ plugin: "tables", reason: "newer", stored: 9 }]);
  assertEquals(made.document.exportCanonicalSnapshot(), before);
});

Deno.test("a chain with a missing step is left alone and named", () => {
  const made = board();
  const before = made.document.exportCanonicalSnapshot();
  const result = migratePlugins(made.document, TABLES_ON, {
    steps: TABLE_STEPS.slice(0, 1),
    targets: TARGET_THREE,
  });
  assertEquals(result.left, [{ plugin: "tables", reason: "missing", stored: 1 }]);
  assertEquals(made.document.exportCanonicalSnapshot(), before);
});

Deno.test("a step that throws puts the board back, names the plugin and lets the others run", () => {
  const made = board();
  const before = made.document.exportCanonicalSnapshot();
  const failing: PluginStep = {
    plugin: "shapes",
    from: 1,
    describe: "shapes 1 to 2",
    migrate: (view) => {
      for (const block of view.items("blocks")) block.setDefault("shapes.half", true);
      throw new TypeError("half way");
    },
  };
  const result = migratePlugins(made.document, new Set(["shapes", "tables"]), {
    steps: [failing, ...TABLE_STEPS],
    targets: new Map<PluginId, number>([["shapes", 2], ["tables", 3]]),
  });
  assertEquals(result.migrated, [{ plugin: "tables", from: 1, to: 3 }]);
  const [left] = result.left;
  assert(left !== undefined && left.reason === "failed" && left.plugin === "shapes");
  assert(left.cause instanceof TypeError);
  assertEquals(stored(made)["shapes.half"], undefined, "the half-done step was undone");
  assertEquals(pluginVersionOf(made.document, "shapes"), 1);
  assert(made.document.exportCanonicalSnapshot() !== before, "the tables did migrate");
});

Deno.test("a stored version that is no version key is never read as a version", () => {
  // Grow-only keys hold `true`; any other value, and a key of no form, reads as no version, so
  // the board is at version 1 and migrates as one that holds none (#1717).
  for (const hostile of ["3", 0, -1, 1.5, false, null, ...PROTOTYPE_WORDS]) {
    const made = board();
    loroOf(made.document).getMap("meta").set("plugin.tables.v.9", hostile);
    loroOf(made.document).getMap("meta").set("plugin.tables.v.x", true);
    made.commit("plugin.tables:1->9");
    assertEquals(pluginVersionOf(made.document, "tables"), 1, String(hostile));
    const result = migratePlugins(made.document, TABLES_ON, {
      steps: TABLE_STEPS,
      targets: TARGET_THREE,
    });
    assertEquals(result.migrated, [{ plugin: "tables", from: 1, to: 3 }], String(hostile));
  }
});

Deno.test("an id that is no plugin in the enabled set migrates nothing", () => {
  const made = board();
  const result = migratePlugins(made.document, new Set([...PROTOTYPE_WORDS, "hologram"]), {
    steps: TABLE_STEPS,
    targets: TARGET_THREE,
  });
  assertEquals(result, { migrated: [], left: [] });
});

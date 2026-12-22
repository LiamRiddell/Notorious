/**
 * The first session after an update runs no step (#1717, ADR-0408): the core keeps each plugin's
 * last release and data version, a plugin whose package is newer is deferred, a downgrade is named
 * and deferred and never lowers the record, and a record that does not read is none.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { declarationOf } from "@notorious/plugins";
import { MAX_RAN_TEXT, sessionOf } from "../src/pluginSession.ts";

Deno.test("plugin session: a first run defers nothing and keeps every plugin's release", () => {
  const session = sessionOf(null);
  assertEquals([...session.deferred], []);
  assertEquals(session.downgraded, []);
  const kept = JSON.parse(session.kept);
  assertEquals(kept.tables, { release: declarationOf("tables")?.release, version: 1 });
  assertEquals(kept.notes, undefined, "a core plugin has no package");
});

Deno.test("plugin session: an updated plugin waits a session, a downgraded one is named", () => {
  const ran = JSON.stringify({
    tables: { release: "0.14.0", version: 1 },
    stamps: { release: "9.0.0", version: 1 },
    // Shapes ran at the release it declares now, so it is neither updated nor downgraded.
    shapes: { release: declarationOf("shapes")?.release, version: 1 },
  });
  const session = sessionOf(ran);
  assertEquals([...session.deferred].sort(), ["stamps", "tables"]);
  assertEquals(session.downgraded, ["stamps"]);
  const kept = JSON.parse(session.kept);
  assertEquals(kept.stamps, { release: "9.0.0", version: 1 }, "never lowered");
  assertEquals(kept.tables.release, declarationOf("tables")?.release);
  // The next session finds nothing new.
  assertEquals([...sessionOf(JSON.stringify({ ...kept, stamps: kept.tables })).deferred], []);
});

Deno.test("plugin session: a record that does not read is none, never a refusal", () => {
  for (
    const value of [
      "not json",
      JSON.stringify([1, 2]),
      JSON.stringify({ tables: { release: "x", version: 1 } }),
      JSON.stringify({ tables: { release: "0.1.0", version: -1 } }),
      "x".repeat(MAX_RAN_TEXT + 1),
      42,
      ...PROTOTYPE_WORDS.map((word) =>
        JSON.stringify({ [word]: { release: "0.1.0", version: 1 } })
      ),
    ]
  ) {
    const session = sessionOf(value);
    assertEquals(session.downgraded, [], String(value).slice(0, 30));
  }
  assert(Object.getPrototypeOf({}) === Object.prototype);
});

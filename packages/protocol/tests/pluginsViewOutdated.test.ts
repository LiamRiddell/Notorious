/**
 * @module
 * The plugins below the open vault's floor, as the snapshot's plugins carry them (ADR-0408 §2):
 * an optional list of plugin names, absent from an older core. A list that is too long, a name that
 * is not a plugin's shape and anything that is not a list are refused, never carried to the page.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { check } from "@notorious/validation";
import { MAX_PLUGINS, PLUGINS_VIEW } from "../src/pluginsView.ts";

/**
 * A view with `outdated`, or none when it is left out.
 */
function view(outdated?: unknown): unknown {
  const base = { enabled: { stickies: true }, pinned: [] };
  return outdated === undefined ? base : { ...base, outdated };
}

Deno.test("a view carries the plugins below the floor, and an older core's view without them reads", () => {
  const read = check(PLUGINS_VIEW, view(["stickies", "tables"]));
  assert(read.ok);
  assertEquals(read.value.outdated, ["stickies", "tables"]);
  const absent = check(PLUGINS_VIEW, view());
  assert(absent.ok);
  assertEquals(absent.value.outdated, undefined);
  assert(check(PLUGINS_VIEW, view([])).ok);
});

Deno.test("hostile: a name of the wrong shape, a flood and a value that is no list are refused", () => {
  for (
    const name of ["Stickies", "9stickies", "stick-ies", "", "x".repeat(41), "a b", "<script>"]
  ) {
    assertFalse(check(PLUGINS_VIEW, view([name])).ok, name);
  }
  assertFalse(
    check(PLUGINS_VIEW, view(Array.from({ length: MAX_PLUGINS + 1 }, () => "tables"))).ok,
  );
  for (const value of ["tables", 7, null, { tables: true }, [1], [null]]) {
    assertFalse(check(PLUGINS_VIEW, view(value)).ok);
  }
});

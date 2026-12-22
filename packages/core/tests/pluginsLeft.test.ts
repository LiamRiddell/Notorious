/**
 * @module
 * A plugin a board left as it was reaches the page (#1572): the core reads what a board worker
 * answers through a schema, keeps each plugin once with why, and tells the page with the next app
 * snapshot's plugins. A hostile answer (a name that is no plugin, script-shaped text, an inherited
 * property's name, a reason no build gives, an oversized list) names nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { type PluginLeftEntry, PluginsLeft, readLeftReports } from "../src/pluginsLeft.ts";
import { PluginSettings } from "../src/pluginSettings.ts";

const BOARD = "01JB8Q00000000000000000BRD";

Deno.test("a worker's answer names each plugin left with why, and nothing else", () => {
  const answer = [
    { board: BOARD, plugin: "tables", reason: "failed" },
    { board: BOARD, plugin: "diagrams", reason: "newer" },
  ];
  assertEquals(readLeftReports(answer), [
    { plugin: "tables", reason: "failed" },
    { plugin: "diagrams", reason: "newer" },
  ]);
  assertEquals(readLeftReports(undefined), [], "an older worker answers none");
  assertEquals(readLeftReports([]), []);
});

Deno.test("a hostile answer names no plugin and touches no prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const plugin of ["hologram", "<script>alert(1)</script>", ...PROTOTYPE_WORDS]) {
      assertEquals(readLeftReports([{ board: BOARD, plugin, reason: "failed" }]), [], plugin);
    }
  });
  assertEquals(readLeftReports([{ board: BOARD, plugin: "tables", reason: "broken" }]), []);
  assertEquals(readLeftReports([{ board: "x", plugin: "tables", reason: "failed" }]), []);
  assertEquals(readLeftReports({ length: 1, 0: { board: BOARD, plugin: "tables" } }), []);
  const flood = Array.from(
    { length: 2_000 },
    () => ({ board: BOARD, plugin: "tables", reason: "failed" }),
  );
  assertEquals(readLeftReports(flood), [], "an oversized answer is refused whole");
});

Deno.test("each plugin is kept once with why, in the order it was told", () => {
  const left = new PluginsLeft();
  assert(left.add([{ plugin: "tables", reason: "failed" }]));
  assert(!left.add([{ plugin: "tables", reason: "failed" }]), "told again, nothing new");
  assert(
    left.add([{ plugin: "tables", reason: "newer" }, { plugin: "stamps", reason: "missing" }]),
  );
  assertEquals(left.view().map((entry) => `${entry.plugin} ${entry.reason}`), [
    "tables failed",
    "tables newer",
    "stamps missing",
  ]);
});

Deno.test("a plugin left as it was reaches the page with the next snapshot", () => {
  const settings = new PluginSettings(true);
  const listeners: ((left: readonly PluginLeftEntry[]) => void)[] = [];
  let changes = 0;
  settings.follow({
    usePlugins: () => Promise.resolve(),
    onPluginsLeft: (listener) => {
      listeners.push(listener);
      return () => {};
    },
  }, () => void changes++);
  assertEquals(settings.view().left, undefined, "none until a board leaves one");
  const [told] = listeners;
  assert(told !== undefined);
  told([{ plugin: "tables", reason: "failed" }]);
  assertEquals(settings.view().left, [{ plugin: "tables", reason: "failed" }]);
  assertEquals(changes, 1, "the page is told");
  told([{ plugin: "tables", reason: "failed" }]);
  assertEquals(changes, 1, "the same plugin again tells nothing new");
});

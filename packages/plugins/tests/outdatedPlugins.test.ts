/**
 * @module
 * The plugins below the open vault's floor (ADR-0408 §2) as the page's host holds them: told by the
 * core's snapshot, each plugin of the table once, its kinds outdated and nothing else changed (the
 * plugin stays on), listeners told only when the set changed, and a name that is no plugin's, a
 * prototype word or a look-alike holding nothing.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { type PluginChange, PluginHost } from "../module.ts";

/**
 * A host with every plugin on, as the page starts, and the changes its listener hears.
 */
function pageHost(): { readonly host: PluginHost; readonly heard: PluginChange[] } {
  const host = new PluginHost({ everyPluginOn: true, openUnreleased: true });
  const heard: PluginChange[] = [];
  host.onChange((change) => heard.push(change));
  return { host, heard };
}

Deno.test("a host holds no outdated plugin until the core names one", () => {
  const { host } = pageHost();
  assertFalse(host.isOutdated("stickies"));
  assertFalse(host.isKindOutdated("sticky"));
});

Deno.test("a plugin below the floor makes its kinds outdated and leaves it on", () => {
  const { host, heard } = pageHost();
  const before = host.version;
  host.replaceOutdated(["stickies"]);
  assert(host.isOutdated("stickies"));
  assert(host.isKindOutdated("sticky"), "its block kind");
  assertFalse(host.isKindOutdated("note"), "another plugin's kind");
  assert(host.isEnabled("stickies"), "the plugin is on, only old");
  assert(host.isKindEnabled("sticky"));
  assert(host.version > before, "caches and cards draw again");
  assertEquals(heard, [{ changed: ["stickies"] }]);
});

Deno.test("naming the same plugins again tells nobody, and naming none clears them", () => {
  const { host, heard } = pageHost();
  host.replaceOutdated(["stickies"]);
  host.replaceOutdated(["stickies", "stickies"]);
  assertEquals(heard.length, 1, "no change, no news");
  host.replaceOutdated([]);
  assertFalse(host.isOutdated("stickies"));
  assertEquals(heard.length, 2);
});

Deno.test("a kind no plugin owns and a value that is no kind are never outdated", () => {
  const { host } = pageHost();
  host.replaceOutdated(["stickies", "tables"]);
  for (const odd of [...PROTOTYPE_WORDS, ...VALUE_EDGES, "<script>alert(1)</script>"]) {
    assertFalse(host.isKindOutdated(odd));
    assertFalse(host.isOutdated(odd));
  }
});

Deno.test("hostile: names that are no plugin's hold nothing and tell nobody", () => {
  const { host, heard } = pageHost();
  const lookAlike = `st${String.fromCodePoint(0x456)}ckies`;
  host.replaceOutdated([
    ...PROTOTYPE_WORDS,
    lookAlike,
    "Stickies",
    "stickies ",
    "",
    "x".repeat(500),
  ]);
  assertEquals(heard, []);
  assertFalse(host.isKindOutdated("sticky"));
});

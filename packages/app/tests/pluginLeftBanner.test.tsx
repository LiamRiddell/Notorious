/**
 * @module
 * The banner of a plugin's data a board left as it was (#1572, ADR-0319): it says first that the
 * work is safe, names the plugin by its display name from Labs, and says what to do (update
 * Notorious for a newer version's data, nothing for a step that failed or is missing); its words
 * are the catalog's under the error's code; and a plugin the page has no row for, a script-shaped
 * name or an inherited property's name is never named.
 */
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { errorMessageKey } from "@notorious/validation/errors";
import { LABS_MESSAGES } from "../src/messages/lazy/labs.ts";
import { namedLeft, PLUGIN_LEFT_WORDS, PluginLeftBanner } from "../src/pluginLeftBanner.tsx";

/**
 * The text a person reads in `html`: its markup without its tags and their attributes.
 */
function readText(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

Deno.test("its words are the catalog's under the error's code", () => {
  const base = errorMessageKey("migration.plugin-left");
  assertEquals(base, "error.migration.pluginLeft", "the message key, as a message id allows");
  for (const key of Object.values(PLUGIN_LEFT_WORDS)) {
    assertStringIncludes(key, `${base}.`);
    assertEquals(typeof Object.getOwnPropertyDescriptor(LABS_MESSAGES, key)?.value, "string", key);
  }
  assertEquals(
    Object.getOwnPropertyDescriptor(LABS_MESSAGES, PLUGIN_LEFT_WORDS.title)?.value,
    "Your work is safe",
  );
});

Deno.test("a newer version's data: the work is safe, the plugin is named and Notorious is to be updated", () => {
  const html = renderToStaticMarkup(
    <PluginLeftBanner left={[{ plugin: "tables", reason: "newer" }]} />,
  );
  const text = readText(html);
  assertStringIncludes(text, "Your work is safe");
  assertStringIncludes(
    text,
    "Some Tables data on this board was made by a newer version of Notorious",
  );
  assertStringIncludes(text, "update Notorious to use it");
  assertFalse(/\btables\b/.test(text), "the plugin's id is never shown");
});

Deno.test("a step that failed or is missing asks nothing of the person", () => {
  for (const reason of ["failed", "missing"] as const) {
    const html = renderToStaticMarkup(<PluginLeftBanner left={[{ plugin: "stamps", reason }]} />);
    const text = readText(html);
    assertStringIncludes(text, "Your work is safe", reason);
    assertStringIncludes(text, "could not be brought up to date");
    assertStringIncludes(text, "there is nothing you need to do");
  }
});

Deno.test("a name that is no plugin never reaches the words", () => {
  for (const plugin of ["<script>alert(1)</script>", "hologram", ...PROTOTYPE_WORDS]) {
    assertEquals(namedLeft([{ plugin, reason: "newer" }]), [], plugin);
    const html = renderToStaticMarkup(<PluginLeftBanner left={[{ plugin, reason: "newer" }]} />);
    assertEquals(html, "", plugin);
  }
  assertEquals(renderToStaticMarkup(<PluginLeftBanner left={[]} />), "");
  // A newer version's data comes first, since only it asks something of the person.
  const order = namedLeft([{ plugin: "stamps", reason: "failed" }, {
    plugin: "tables",
    reason: "newer",
  }]);
  assertEquals(order.map((entry) => entry.reason), ["newer", "failed"]);
});

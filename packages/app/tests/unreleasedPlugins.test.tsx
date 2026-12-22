/**
 * @module
 * A plugin held back until its own release, on the page (ADR-0403): Labs does not list it, a block
 * of its kind is a placeholder that says, by the plugin's display name, its feature is not
 * released yet and offers no Open Labs, and the page holds back only what the core's snapshot
 * names. A snapshot that names a released plugin, a prototype word or a look-alike holds nothing
 * back.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { PLUGIN_IDS, PluginHost, pluginOf, PLUGINS } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import { applyPagePlugins, kindIsUnreleased, PAGE_PLUGINS } from "../src/pagePlugins.ts";
import { PlaceholderCard } from "../src/placeholderCard.tsx";
import { listedInLabs, pluginIsOn } from "../src/labsSettings.tsx";
import { LABS_MESSAGES } from "../src/messages/lazy/labs.ts";

/**
 * A view with every plugin on and `unreleased` held back, as a core would send it.
 */
function view(unreleased: readonly string[]): PluginsView {
  return {
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, !unreleased.includes(id)])),
    pinned: [],
    unreleased: [...unreleased],
  };
}

/**
 * Runs `body` with the page told `unreleased`, putting every plugin back on after.
 */
function withHeld(unreleased: readonly string[], body: () => void): void {
  applyPagePlugins(view(unreleased));
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * A stamp at its stored place and size.
 */
function stamp(): SceneBlock {
  return {
    id: "s1",
    kind: "stamp",
    x: 0,
    y: 0,
    w: 320,
    h: 160,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

/**
 * The text a person reads in `html`: its markup without its tags and their attributes.
 */
function readText(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

Deno.test("a held-back kind's block says its feature is not released yet, by name, with no Open Labs", () => {
  withHeld(["stamps"], () => {
    assert(kindIsUnreleased("stamp"));
    const html = renderToStaticMarkup(<PlaceholderCard block={stamp()} results={[]} />);
    const text = readText(html);
    assertStringIncludes(text, "Coming in a later release: Stamps");
    assertStringIncludes(text, "This stamp comes from a feature that is not released yet.");
    assertFalse(text.includes("Open Labs"), "nothing offers to turn it on");
    assertFalse(text.includes("turned off"));
    assertFalse(html.includes("<button"), "nothing to press");
    assertStringIncludes(html, "data-placeholder-unreleased");
    assertStringIncludes(html, "width:320px;height:160px", "at the block's stored size");
  });
});

Deno.test("the same block with the plugin only turned off offers Labs as before", () => {
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, id !== "stamps"])),
    pinned: [],
    unreleased: [],
  });
  try {
    assertFalse(kindIsUnreleased("stamp"));
    const text = readText(renderToStaticMarkup(<PlaceholderCard block={stamp()} results={[]} />));
    assertStringIncludes(text, "The Stamps plugin is turned off");
    assertStringIncludes(text, "Open Labs");
  } finally {
    applyPagePlugins(undefined);
  }
});

Deno.test("Labs leaves out what the snapshot holds back, and lists it when the switch opened it", () => {
  const stamps = pluginOf("stamps");
  const tables = pluginOf("tables");
  const notes = pluginOf("notes");
  assert(stamps !== undefined && tables !== undefined && notes !== undefined);
  assertFalse(listedInLabs(view(["stamps"]), stamps));
  assert(listedInLabs(view(["stamps"]), tables));
  assert(listedInLabs(view([]), stamps), "a development run's snapshot holds nothing back");
  assert(listedInLabs(undefined, stamps), "an older core's snapshot says nothing");
  assertFalse(listedInLabs(view([]), notes), "a core plugin has no switch row");
});

Deno.test("hostile: a snapshot cannot hold back a released plugin, a core plugin or a made-up name", () => {
  const lookAlike = `st${String.fromCodePoint(0x430)}mps`;
  applyPagePlugins({
    enabled: Object.fromEntries(PLUGIN_IDS.map((id) => [id, true])),
    pinned: [],
    unreleased: ["stickies", "notes", lookAlike, ...PROTOTYPE_WORDS],
  });
  try {
    assertEquals(PAGE_PLUGINS.snapshot().unreleased, []);
    assert(PAGE_PLUGINS.isEnabled("stickies"));
    assert(PAGE_PLUGINS.isEnabled("stamps"), "only the core's own word holds the stamps back");
    assertFalse(kindIsUnreleased("sticky"));
    assertFalse(kindIsUnreleased("<script>alert(1)</script>"));
  } finally {
    applyPagePlugins(undefined);
  }
});

Deno.test("the page follows the core as a development run opens the plugin, with no reload", () => {
  withHeld(["stamps"], () => {
    assertFalse(PAGE_PLUGINS.isEnabled("stamps"));
    applyPagePlugins(view([]));
    assert(PAGE_PLUGINS.isEnabled("stamps") && PAGE_PLUGINS.isKindEnabled("stamp"));
  });
});

Deno.test("the packaged build's Labs lists only plugins the alpha ships, each on, and says so", () => {
  // The shipped app's host: no developer switch (so the held plugins stay held) and the manifests'
  // own defaults (ADR-0424).
  const view = new PluginHost().snapshot();
  const listed = PLUGINS.filter((plugin) => listedInLabs(view, plugin));
  assert(listed.length > 0, "Labs lists something");
  const heldBack = ["tables", "stamps", "layers", "tags", "voting", "sync", "diagrams"];
  for (const id of heldBack) {
    assertFalse(listed.some((plugin) => plugin.id === id), `${id} is not in Labs`);
    assertEquals(view.enabled[id], false, `${id} is off`);
  }
  for (const plugin of listed) assert(pluginIsOn(view, plugin), `${plugin.id} is on by default`);
  const words = LABS_MESSAGES["settings.page.labsDescription"];
  assertFalse(words.includes("off by default"), "the words do not claim the opposite");
  assertStringIncludes(words, "on in this release");
  // No line in Labs names a feature the alpha holds back inside a plugin it ships (ADR-0421).
  const lines = Object.entries(LABS_MESSAGES).filter(([id]) => id.endsWith(".description"));
  for (const [id, line] of lines) {
    for (const held of ["UML", "BPMN", "wireframe", "mind map", "emoji", "react"]) {
      assertFalse(line.toLowerCase().includes(held.toLowerCase()), `${id} names ${held}`);
    }
  }
});

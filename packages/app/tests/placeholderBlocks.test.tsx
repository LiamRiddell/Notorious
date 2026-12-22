/**
 * @module
 * A block of a kind whose plugin is off is a read-only placeholder on the page (#1561, ADR-0357):
 * its view has the placeholder card and nothing to edit, add, make or press; the card names the
 * plugin by its display name and offers Open Labs; the menu only locks or deletes it and the bar
 * shows nothing; turning the plugin on gives back the kind's own view with no reload; and a
 * hostile kind name is drawn as text.
 */
import "#every-plugin-model";
import { STICKY_VIEW } from "#sticky-page";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { blockDefinition, NO_STYLE } from "@notorious/model/blocks";
import { PLUGIN_IDS } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import { applyPagePlugins } from "../src/pagePlugins.ts";
import { viewOf } from "../src/blocks/registry.ts";
import { isPlaceholderView } from "../src/placeholderView.ts";
import { openLabs, PlaceholderCard } from "../src/placeholderCard.tsx";
import { selectionMenu } from "../src/blocks/selectionMenu.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { useAppStore } from "../src/store/appStore.ts";

const CORE = ["canvas", "notes", "links", "search", "markdownExport", "vault", "agents"];

/**
 * A view with the plugins in `on` on, besides the core, and every other plugin off.
 */
function view(on: readonly string[] = []): PluginsView {
  const enabled = PLUGIN_IDS.map((id) => [id, CORE.includes(id) || on.includes(id)]);
  return { enabled: Object.fromEntries(enabled), pinned: [] };
}

/**
 * Runs `body` with only the core plugins on and `on`, putting every plugin back on after.
 */
function withPlugins(on: readonly string[], body: () => void): void {
  applyPagePlugins(view(on));
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * A block of `kind` at its stored place and size.
 */
function block(id: string, kind: string, locked = false): SceneBlock {
  return {
    id,
    kind,
    x: 40,
    y: 60,
    w: 480,
    h: 220,
    title: "Trip",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked,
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

Deno.test("a hidden kind's view is its placeholder: nothing to edit, add, make or press", () => {
  withPlugins([], () => {
    const table = viewOf("group");
    assert(table !== undefined && isPlaceholderView(table));
    assertEquals(table.definition, blockDefinition("group"), "it keeps its place and size");
    assertEquals([table.editing, table.tool, table.opens], [null, null, null]);
    assertEquals([table.makes.length, table.toolbar.length], [0, 0]);
    assertEquals(table.card.measuresHeight, false, "drawn at its stored size, never measured");
    assertFalse(isPlaceholderView(viewOf("note")), "a core kind keeps its own view");
    assert(viewOf("group") === table, "one placeholder for each kind, kept");
  });
});

Deno.test("turning the plugin on gives back the kind's own view at once, and off the placeholder", () => {
  withPlugins([], () => {
    assert(isPlaceholderView(viewOf("sticky")));
    applyPagePlugins(view(["stickies"]));
    assert(viewOf("sticky") === STICKY_VIEW, "the kind's own view, with no reload");
    applyPagePlugins(view([]));
    assert(isPlaceholderView(viewOf("sticky")));
  });
});

Deno.test("the placeholder card names the plugin by its display name and offers Open Labs", () => {
  const html = renderToStaticMarkup(
    <PlaceholderCard block={block("t1", "table")} results={[]} />,
  );
  const text = readText(html);
  assertStringIncludes(text, "The Tables plugin is turned off");
  assertStringIncludes(text, "Open Labs");
  assertFalse(/\btables\b/.test(text), "the plugin's id is never shown");
  assertStringIncludes(html, "width:480px;height:220px", "at the block's stored size");
});

Deno.test("Open Labs opens Settings on Labs, and a sticky names its plugin", () => {
  const html = renderToStaticMarkup(<PlaceholderCard block={block("s1", "sticky")} results={[]} />);
  assertStringIncludes(readText(html), "The Sticky notes plugin is turned off");
  useAppStore.getState().openSettings(null);
  openLabs();
  assertEquals(useAppStore.getState().settings, "labs");
  useAppStore.getState().openSettings(null);
});

Deno.test("prototype words and script-shaped text as a kind are drawn as text, never run", () => {
  for (const kind of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "<img onerror=x>"]) {
    const html = renderToStaticMarkup(<PlaceholderCard block={block("x", kind)} results={[]} />);
    assertFalse(html.includes("<script"), kind);
    assertFalse(html.includes("<img"), kind);
    assertStringIncludes(readText(html), "a plugin", kind);
  }
});

Deno.test("a placeholder's menu only locks or deletes it, and its bar shows nothing", () => {
  withPlugins([], () => {
    const options = { lockedBy: () => undefined, covers: true };
    const free = selectionMenu([], [block("t1", "table")], options);
    assertEquals(free.sections.map((rows) => rows.map((row) => row.id)), [["lock"], ["delete"]]);
    const mixed = selectionMenu([], [block("t1", "table"), block("n1", "note")], options);
    assertEquals(mixed.sections.flat().map((row) => row.id), ["lock", "delete"]);
    const locked = selectionMenu([], [block("t1", "table", true)], options);
    assertEquals(locked.sections.map((rows) => rows.map((row) => row.id)), [["unlock"]]);
    const offer = { kind: "table", sections: [], blocks: [block("t1", "table")] };
    assertEquals(
      composeToolbar([offer], { editing: false, covers: true, lockedBy: () => undefined }),
      [],
    );
  });
});

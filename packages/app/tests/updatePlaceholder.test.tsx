/**
 * @module
 * A block of a plugin that runs below the open vault's floor (ADR-0408 §2) is the kit's Update
 * placeholder: the core tells the page which plugins are below the floor in the snapshot, the
 * kind's view becomes the read-only placeholder, its card says "Update Notorious to work with" the
 * plugin's display name and offers Update, the menu keeps Lock and drops Delete (the board's gate
 * refuses it), the bar shows nothing, and clearing the floor gives the kind's own view back.
 * Hostile: names that are no plugin's, prototype words, script-shaped text and Update pressed
 * twice.
 */
import "#every-plugin-model";
import { STICKY_VIEW } from "#sticky-page";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { PLUGIN_IDS } from "@notorious/plugins";
import type { PluginsView } from "@notorious/protocol";
import { applyPagePlugins, kindNeedsUpdate } from "../src/pagePlugins.ts";
import { viewOf } from "../src/blocks/registry.ts";
import { isPlaceholderView } from "../src/placeholderView.ts";
import { PlaceholderCard } from "../src/placeholderCard.tsx";
import { selectionMenu } from "../src/blocks/selectionMenu.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { kindIsShown } from "../src/blocks/pluginRows.ts";
import { CardActionsContext } from "../src/blocks/shared/cardActions.ts";
import { pressGuard, UPDATE_PRESS_MS, UpdateBody } from "../src/blocks/shared/updateBody.tsx";
import { WithMessages } from "../src/withMessages.tsx";

/**
 * A snapshot's plugins with every plugin on except `off`, and `outdated` below the floor.
 */
function view(outdated: readonly string[] | undefined, off: readonly string[] = []): PluginsView {
  const enabled = PLUGIN_IDS.map((id) => [id, !off.includes(id)]);
  return {
    enabled: Object.fromEntries(enabled),
    pinned: [],
    ...(outdated === undefined ? {} : { outdated: [...outdated] }),
  };
}

/**
 * Runs `body` with the plugins in `outdated` below the floor, every plugin back to normal after.
 */
function below(
  outdated: readonly string[] | undefined,
  body: () => void,
  off: readonly string[] = [],
): void {
  applyPagePlugins(view(outdated, off));
  try {
    body();
  } finally {
    applyPagePlugins(undefined);
  }
}

/**
 * A block of `kind` at its stored place and size.
 */
function block(kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 40,
    y: 60,
    w: 240,
    h: 200,
    title: "Trip",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * The card drawn to markup with the block views' words in.
 */
function draw(source: SceneBlock): string {
  return renderToStaticMarkup(
    <WithMessages slice="blockViews">
      <PlaceholderCard block={source} results={[]} />
    </WithMessages>,
  );
}

/**
 * The text a person reads in `html`.
 */
function readText(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

Deno.test("a plugin below the floor makes its kind's view the placeholder, and clearing gives it back", () => {
  below(["stickies"], () => {
    const sticky = viewOf("sticky");
    assert(sticky !== undefined && isPlaceholderView(sticky));
    assertEquals([sticky.editing, sticky.tool, sticky.opens], [null, null, null]);
    assertEquals(sticky.makes.length, 0, "nothing makes one");
    assertFalse(kindIsShown("sticky"));
    assert(kindNeedsUpdate("sticky"));
    assertFalse(isPlaceholderView(viewOf("note")), "another plugin's kind keeps its view");
    applyPagePlugins(view([]));
    assert(viewOf("sticky") === STICKY_VIEW, "the kind's own view once the floor clears");
    applyPagePlugins(view(["stickies"]));
    assert(isPlaceholderView(viewOf("sticky")));
    applyPagePlugins(view(undefined));
    assert(viewOf("sticky") === STICKY_VIEW, "a snapshot with no list clears it");
  });
});

Deno.test("the card asks for the update by the plugin's display name and offers Update", () => {
  below(["stickies"], () => {
    const html = draw(block("sticky"));
    const text = readText(html);
    assertStringIncludes(text, "Update Notorious to work with Sticky notes");
    assertStringIncludes(text, "It was made by a newer version. It is kept as it is");
    assertStringIncludes(html, `data-placeholder-state="updateRequired"`);
    assertStringIncludes(html, ">Update<");
    assertFalse(text.includes("Open Labs") || text.includes("turned off"), "the plugin is on");
    assertFalse(/\bstickies\b/.test(text), "the plugin's id is never shown");
    assertStringIncludes(html, "width:240px;height:200px", "at the block's stored size");
  });
});

Deno.test("a block drawn before the floor is known is its own card, never the update words", () => {
  below(undefined, () => {
    assertFalse(readText(draw(block("sticky"))).includes("Update Notorious"));
    assertFalse(kindNeedsUpdate("sticky"));
  });
});

Deno.test("a plugin that is off says it is off, even when it is also below the floor", () => {
  below(["stickies"], () => {
    const text = readText(draw(block("sticky")));
    assertStringIncludes(text, "The Sticky notes plugin is turned off");
    assertStringIncludes(text, "Open Labs");
    assertFalse(text.includes("Update Notorious"));
  }, ["stickies"]);
});

Deno.test("the menu locks or unlocks an outdated block and never offers Delete, and the bar shows nothing", () => {
  below(["stickies"], () => {
    const options = { lockedBy: () => undefined, covers: true };
    const free = selectionMenu([], [block("sticky")], options);
    assertEquals(free.sections.map((rows) => rows.map((row) => row.id)), [["lock"]]);
    const mixed = selectionMenu([], [block("sticky"), block("note", { id: "n" })], options);
    assertEquals(mixed.sections.flat().map((row) => row.id), ["lock"]);
    const locked = selectionMenu([], [block("sticky", { locked: true })], options);
    assertEquals(locked.sections.map((rows) => rows.map((row) => row.id)), [["unlock"]]);
    const offer = { kind: "sticky", sections: [], blocks: [block("sticky")] };
    assertEquals(
      composeToolbar([offer], { editing: false, covers: true, lockedBy: () => undefined }),
      [],
    );
  });
});

Deno.test("Update draws with the person's own app command, and a second press at once runs nothing", () => {
  below(["stickies"], () => {
    const html = renderToStaticMarkup(
      <CardActionsContext.Provider
        value={{ run: () => {}, runApp: () => {}, naming: null }}
      >
        <WithMessages slice="blockViews">
          <UpdateBody block={block("sticky")} width={240} height={200} />
        </WithMessages>
      </CardActionsContext.Provider>,
    );
    assertStringIncludes(html, ">Update<");
  });
  let clock = 1_000;
  const guard = pressGuard(() => clock);
  assert(guard(), "the first press runs");
  assertFalse(guard(), "pressed again at once");
  clock += UPDATE_PRESS_MS - 1;
  assertFalse(guard(), "still the same press");
  clock += 1;
  assert(guard(), "a press after the window is a new one");
  assertFalse(guard());
  // A clock that runs backward never lets a double press through.
  clock -= 10_000;
  assertFalse(guard());
});

Deno.test("hostile: a name that is no plugin's, a prototype word or a script-shaped kind updates nothing", () => {
  const hostile = [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "Stickies", "stickies "];
  below(hostile, () => {
    assert(viewOf("sticky") === STICKY_VIEW, "no plugin of the table was named");
    for (const kind of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "<img onerror=x>"]) {
      assertFalse(kindNeedsUpdate(kind));
      const html = draw(block(kind, { title: "<script>alert(2)</script>" }));
      assertFalse(html.includes("<script"), kind);
      assertFalse(html.includes("<img"), kind);
      assertFalse(html.includes("Update Notorious"), kind);
    }
  });
  // A real plugin's block with script-shaped text in its own fields draws only the catalog's words.
  below(["stickies"], () => {
    const html = draw(block("sticky", { title: "<script>alert(3)</script>", text: "<b>x</b>" }));
    assertFalse(html.includes("<script"));
    assertFalse(html.includes("alert(3)"));
  });
});

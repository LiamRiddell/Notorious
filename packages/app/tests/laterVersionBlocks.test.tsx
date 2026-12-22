/**
 * @module
 * A block of a kind this build does not know, a later version's (#1570), is the read-only
 * placeholder on the page whatever the plugins say: the core hands it over as a plain card marked
 * `foreign`, and its view is the placeholder's, with nothing to edit, open or press; its card says
 * it was made in a newer version of Notorious and offers nothing; its menu only locks it, never
 * deletes it; and its bar shows nothing. A block of the same kind not so marked keeps its own view.
 */
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { viewOf } from "../src/blocks/registry.ts";
import { isForeignBlock } from "../src/blocks/shared/foreignBlock.ts";
import { isPlaceholderView, viewOfBlock } from "../src/placeholderView.ts";
import { PlaceholderCard } from "../src/placeholderCard.tsx";
import { selectionMenu } from "../src/blocks/selectionMenu.ts";
import { composeToolbar } from "../src/blocks/selectionToolbar.ts";
import { activationOf, enterRequest, pointerRequest } from "../src/editing/entryRequests.ts";

/**
 * A block as the core hands it over: a note, marked `foreign` when it is a later version's.
 */
function block(id: string, foreign: boolean, locked = false): SceneBlock {
  const plain = {
    id,
    kind: "note",
    x: 40,
    y: 60,
    w: 120,
    h: 90,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked,
    lockedBy: null,
    style: NO_STYLE,
  };
  // The scene keeps the block as the core sent it, its `foreign` field with it.
  const marked = { ...plain, foreign: true };
  return foreign ? marked : plain;
}

/**
 * The text a person reads in `html`: its markup without its tags and their attributes.
 */
function readText(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

Deno.test("a later version's block is drawn and handled by the placeholder, whatever the plugins say", () => {
  const later = block("later", true);
  assert(isForeignBlock(later));
  const view = viewOfBlock(viewOf, later);
  assert(view !== undefined && isPlaceholderView(view));
  assertEquals([view.editing, view.tool, view.opens], [null, null, null]);
  assertFalse(isPlaceholderView(viewOfBlock(viewOf, block("n1", false))), "a note is a note");
  assertFalse(isForeignBlock(undefined) || isForeignBlock({ foreign: "true" }));
  assertEquals(viewOfBlock(viewOf, undefined), undefined);
});

Deno.test("no way into an edit opens on a later version's block", () => {
  const later = block("later", true);
  assertEquals(activationOf(later), null);
  // The placeholder has no editing of its own, so the edit controller is asked for the plain
  // caret it refuses for a block with nothing to edit.
  assertEquals(pointerRequest(later, { x: 1, y: 1 }), { entry: "pointer", caret: { x: 1, y: 1 } });
  assertEquals(enterRequest(later), { entry: "end" });
});

Deno.test("its card says it was made in a newer version, at its stored size, and offers nothing", () => {
  const html = renderToStaticMarkup(<PlaceholderCard block={block("later", true)} results={[]} />);
  const text = readText(html);
  assertStringIncludes(text, "Made in a newer version of Notorious");
  assertStringIncludes(text, "Update Notorious to see and change it.");
  assertFalse(text.includes("Open Labs"), "no plugin turns it on");
  assertFalse(text.includes("note"), "the kind it is carried as is never named");
  assertStringIncludes(html, "width:120px;height:90px");
});

Deno.test("its menu only locks or unlocks it, never deletes it, and its bar shows nothing", () => {
  const options = { lockedBy: () => undefined, covers: true };
  const free = selectionMenu([], [block("later", true)], options);
  assertEquals(free.sections.map((rows) => rows.map((row) => row.id)), [["lock"]]);
  const mixed = selectionMenu([], [block("later", true), block("n1", false)], options);
  assertEquals(mixed.sections.flat().map((row) => row.id), ["lock"]);
  const locked = selectionMenu([], [block("later", true, true)], options);
  assertEquals(locked.sections.map((rows) => rows.map((row) => row.id)), [["unlock"]]);
  const offer = { kind: "note", sections: [], blocks: [block("later", true)] };
  assertEquals(
    composeToolbar([offer], { editing: false, covers: true, lockedBy: () => undefined }),
    [],
  );
});

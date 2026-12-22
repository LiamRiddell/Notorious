/**
 * @module
 * The composed plugins' parts of notes (`noteParts.ts`, #1544): an editor part is loaded once
 * whatever its plugin's switch and read only while its plugin is on, so with the plugin off a note's
 * editor draws the kit's lines and asks nothing; a part that cannot load is reported and the others
 * still load; the kit's lines draw no answer and keep each line's colors. Boundary: loading twice,
 * no part joined. Hostile: an editor part that rejects, prototype words as line texts.
 */
import { assert, assertEquals, assertStrictEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { PAGE_PLUGINS } from "../src/pagePlugins.ts";
import {
  joinNoteParts,
  loadNoteEditorParts,
  noteEditorPart,
} from "../src/blocks/shared/noteParts.ts";
import type { NoteEditorPart, NotePart, RestingNotes } from "../src/blocks/shared/notePart.ts";
import { KIT_LINES } from "../src/blocks/note/noteDecorations.ts";
import { kitSpans } from "../src/blocks/note/kitColors.ts";
import { reported } from "./reportsHeard.ts";

/**
 * Colors no note at rest.
 */
const NO_RESTING: RestingNotes = {
  colors: () => undefined,
  want: () => {},
  forgetNamed: () => {},
  subscribe: () => () => {},
};

/**
 * An editor part whose edits draw the kit's lines.
 */
const EDITOR: NoteEditorPart = {
  open: () => ({ lines: KIT_LINES, extension: [], update: () => {} }),
};

Deno.test("note parts: an editor part loads once and is read only while its plugin is on", async () => {
  let loads = 0;
  const note: NotePart = {
    resting: () => NO_RESTING,
    editor: () => {
      loads += 1;
      return Promise.resolve(EDITOR);
    },
  };
  joinNoteParts([{ plugin: "solve", note }]);
  await loadNoteEditorParts();
  await loadNoteEditorParts();
  assertEquals(loads, 1, "loaded once");
  assertStrictEquals(noteEditorPart(), EDITOR);
  PAGE_PLUGINS.set("solve", false);
  try {
    assertEquals(noteEditorPart(), undefined, "with the plugin off a note's editor reads none");
  } finally {
    // The page's host starts with every plugin on.
    PAGE_PLUGINS.set("solve", true);
  }
  assertStrictEquals(noteEditorPart(), EDITOR, "on again, the part loaded is read at once");
});

Deno.test("note parts: hostile: a part that cannot load is reported and the others still load", async () => {
  const failing: NotePart = {
    resting: () => NO_RESTING,
    editor: () => Promise.reject(new TypeError("the chunk is gone")),
  };
  let loaded = false;
  const working: NotePart = {
    resting: () => NO_RESTING,
    editor: () => {
      loaded = true;
      return Promise.resolve(EDITOR);
    },
  };
  joinNoteParts([{ plugin: "voting", note: failing }, { plugin: "timers", note: working }]);
  const heard = await reported(() => loadNoteEditorParts());
  assertEquals(heard.length, 1);
  assert(heard[0] instanceof TypeError);
  assert(loaded);
});

Deno.test("note parts: the kit's lines draw no answer and the kit's colors, asking nothing", async () => {
  let redrawn = 0;
  const lines = KIT_LINES(() => redrawn++);
  assertEquals(lines.answer(0, "2 * 3"), undefined);
  assertEquals(lines.colorsOf("2 km to miles"), kitSpans("2 km to miles"));
  assertEquals(lines.shown, undefined, "no lines on screen are asked about");
  assertEquals(redrawn, 0);
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) assertEquals(lines.answer(0, word), undefined);
  });
});

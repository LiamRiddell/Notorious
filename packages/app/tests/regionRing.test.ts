/**
 * @module
 * The ring F6 goes round and the memory of each region's last part (design specification 4.19,
 * #1731): the next and the previous region wrap at the ends and pass over a region that is not on
 * screen; from outside every region the keyboard goes to the board; each region gives back the part
 * that last held the keyboard while it can still take it, and a region named like a prototype word
 * is never a key.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { REGION_ORDER } from "../src/boardFocus.ts";
import {
  MAX_REMEMBERED_REGIONS,
  RegionEntry,
  RegionMemory,
  stepRegion,
} from "../src/regionRing.ts";

/**
 * Stops named `names`, each with its own name as the part the keyboard goes to.
 */
const stops = (...names: string[]) => names.map((name) => ({ name, entry: name }));

Deno.test("region order: the title bar, rail, people, board, context toolbar, panel, chat, controls and toasts", () => {
  assertEquals([...REGION_ORDER], [
    "title",
    "tools",
    "people",
    "board",
    "toolbar",
    "panel",
    "chat",
    "view",
    "toasts",
  ]);
  assertEquals(Object.isFrozen(REGION_ORDER), true);
});

Deno.test("region ring: the next region and the one before, wrapping at the ends", () => {
  const all = stops("title", "tools", "board", "view");
  assertEquals(stepRegion(all, "title", 1)?.name, "tools");
  assertEquals(stepRegion(all, "view", 1)?.name, "title");
  assertEquals(stepRegion(all, "title", -1)?.name, "view");
  assertEquals(stepRegion(all, "board", -1)?.name, "tools");
});

Deno.test("region ring: a region not on screen is no stop, so the ring skips it", () => {
  // The context toolbar, panel and chat are not shown: F6 from the board goes to the controls.
  const shown = stops("title", "tools", "board", "view");
  assertEquals(stepRegion(shown, "board", 1)?.name, "view");
  // From a region that was on screen a moment ago and is not now, it goes to the board.
  assertEquals(stepRegion(shown, "panel", 1)?.name, "board");
  assertEquals(stepRegion(shown, "panel", -1)?.name, "board");
});

Deno.test("region ring: from outside every region the keyboard goes to the board, or to the first or last without one", () => {
  const all = stops("title", "board", "view");
  assertEquals(stepRegion(all, null, 1)?.name, "board");
  assertEquals(stepRegion(all, null, -1)?.name, "board");
  const none = stops("title", "tools", "view");
  assertEquals(stepRegion(none, null, 1)?.name, "title");
  assertEquals(stepRegion(none, null, -1)?.name, "view");
});

Deno.test("region ring: one region goes round to itself, and no region is no stop", () => {
  const one = stops("board");
  assertEquals(stepRegion(one, "board", 1)?.name, "board");
  assertEquals(stepRegion(one, "board", -1)?.name, "board");
  assertEquals(stepRegion([], "board", 1), null);
  assertEquals(stepRegion([], null, -1), null);
});

Deno.test("region ring: a name from outside that is no region steps from the board", async () => {
  const all = stops("title", "board", "view");
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "", "Board", "bοard", "board "]) {
      assertEquals(stepRegion(all, word, 1)?.name, "board", word);
    }
  });
});

Deno.test("region memory: a region gives back the part it last held while it can still take the keyboard", () => {
  const memory = new RegionMemory<string>(REGION_ORDER);
  assertEquals(memory.recall("tools", () => true), null, "nothing remembered yet");
  memory.remember("tools", "pen");
  memory.remember("tools", "sticky");
  assertEquals(memory.recall("tools", () => true), "sticky", "the last one wins");
  assertEquals(memory.recall("title", () => true), null, "each region has its own");
  // A part that cannot take the keyboard any more is forgotten, so the next ask is the region's own.
  assertEquals(memory.recall("tools", (part) => part !== "sticky"), null);
  assertEquals(memory.size, 0);
  assertEquals(memory.recall("tools", () => true), null);
});

Deno.test("region memory: only a region of the window is kept, and no prototype word is a key", async () => {
  const memory = new RegionMemory<string>(REGION_ORDER);
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "", "Board", "bοard", "board ", "title\0"]) {
      memory.remember(word, "x");
      assertEquals(memory.recall(word, () => true), null, word);
    }
    assertEquals(memory.size, 0);
  });
});

Deno.test("region memory: a caller that names regions without limit keeps at most the bound", () => {
  const names = Array.from({ length: MAX_REMEMBERED_REGIONS * 2 }, (_unused, at) => `r${at}`);
  const memory = new RegionMemory<number>(names);
  names.forEach((name, at) => memory.remember(name, at));
  assertEquals(memory.size, MAX_REMEMBERED_REGIONS);
  assert(memory.recall(names[0] ?? "", () => true) === 0);
  assertEquals(memory.recall(names[names.length - 1] ?? "", () => true), null);
});

Deno.test("regions: every region of the order is drawn by a part of the window that marks it", async () => {
  const marks: Record<string, string> = {
    title: "../src/titleBar.tsx",
    tools: "../src/railColumn.tsx",
    people: "../src/boardChrome.tsx",
    board: "../src/boardStop.tsx",
    toolbar: "../src/contextToolbar.tsx",
    panel: "../../ui/src/parts/dockedPanel.tsx",
    chat: "../../plugin-presence/src/chatBox.tsx",
    view: "../src/boardChrome.tsx",
    toasts: "../src/toastLayer.tsx",
  };
  assertEquals(Object.keys(marks).sort(), [...REGION_ORDER].sort());
  for (const [name, file] of Object.entries(marks)) {
    const source = await Deno.readTextFile(new URL(file, import.meta.url));
    // Marked as a literal attribute, through the REGION name, or on a node made in code.
    const named = source.includes(`"${name}"`);
    const marked = source.includes(`data-region="${name}"`) ||
      named && (source.includes("REGION") || source.includes('dataset["region"]'));
    assert(marked, `${name} is marked in ${file}`);
  }
});

Deno.test("region entry: the keyboard coming into a region says its name once per move (#1731)", () => {
  const entry = new RegionEntry(REGION_ORDER);
  assertEquals(entry.enter("title"), "title", "the first region, from page load");
  assertEquals(entry.enter("title"), null, "another part of the same region says nothing");
  assertEquals(entry.enter("tools"), "tools");
  assertEquals(entry.enter("board"), "board");
  assertEquals(entry.enter("tools"), "tools", "back to a region is entering it again");
});

Deno.test("region entry: leaving every region for a moment and coming back to the same one says nothing", () => {
  const entry = new RegionEntry(REGION_ORDER);
  assertEquals(entry.enter("tools"), "tools");
  // A flyout, a menu or a dialog draws outside every region: opened and closed again is no move.
  assertEquals(entry.enter(null), null, "out to a menu");
  assertEquals(entry.enter("tools"), null, "back to the rail it came from");
  assertEquals(entry.enter(null), null);
  assertEquals(entry.enter("board"), "board", "but a different region is a move");
});

Deno.test("region entry: a name that is no region of the window is never said", async () => {
  const entry = new RegionEntry(REGION_ORDER);
  await expectPrototypeUntouched(() => {
    for (const word of [...PROTOTYPE_WORDS, "", "Board", "bοard", "board ", "title\0", "timer"]) {
      assertEquals(entry.enter(word), null, word);
    }
  });
  assertEquals(entry.enter("view"), "view", "the next real region is still heard");
});

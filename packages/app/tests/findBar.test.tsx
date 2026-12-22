/**
 * The find bar's words and keys (findBar.tsx, #210): the count, the note under the field, and
 * which key runs which command.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import type { FindView } from "../src/boardFind.ts";
import {
  fieldKey,
  FIND_ISLAND,
  FIND_ROW,
  findCount,
  findNote,
  replaceKey,
  replaceOutcome,
} from "../src/findBar.tsx";

const BASE: FindView = {
  query: "plan",
  filter: "all",
  replacing: false,
  replacement: "",
  matchCase: false,
  wholeWord: false,
  outcome: null,
  replacingNow: false,
  matches: [],
  total: 0,
  current: null,
  searching: false,
  indexing: false,
  savedIndexOff: false,
  opened: 1,
};

/**
 * A view of `count` notes with `current` chosen.
 */
function view(count: number, current: number | null, total = count, more = {}): FindView {
  const matches = Array.from({ length: count }, (_, at) => ({
    id: `n${at}`,
    kind: "note",
    hidden: false,
  }));
  return { ...BASE, matches, total, current, ...more };
}

Deno.test("findCount: nothing for an empty query, No results, and Searching while one is awaited", () => {
  assertEquals(findCount({ ...BASE, query: "" }), "");
  assertEquals(findCount(BASE), "No results");
  assertEquals(findCount({ ...BASE, searching: true }), "Searching");
});

Deno.test("findCount: the place among the matches, and the count before the first step", () => {
  assertEquals(findCount(view(12, 2)), "3 of 12");
  assertEquals(findCount(view(12, null)), "12 results");
  assertEquals(findCount(view(1, null)), "1 result");
  assertEquals(findCount(view(1, 0)), "1 of 1");
});

Deno.test("findCount: a total past the matches listed gets a plus, and big numbers are grouped", () => {
  assertEquals(findCount(view(1000, 999, 4000)), "1,000 of 1,000+");
  assertEquals(findCount(view(2, null, 5)), "2+ results");
});

Deno.test("findNote: says so for a hidden frame and while the index reads, else nothing", () => {
  assertEquals(findNote(view(2, 0)), "");
  const hidden = { ...view(1, 0), matches: [{ id: "n0", kind: "note", hidden: true }] };
  assertEquals(findNote(hidden), "In a hidden frame");
  assertEquals(
    findNote(view(2, 0, 2, { indexing: true })),
    "Still indexing: results may be incomplete",
  );
  assertEquals(findNote(view(2, null, 2, { indexing: true })).startsWith("Still"), true);
});

/**
 * A key event as the field sees it.
 */
function key(name: string, more: Record<string, boolean> = {}) {
  return {
    key: name,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    defaultPrevented: false,
    nativeEvent: { isComposing: false },
    ...more,
  };
}

Deno.test("fieldKey: Enter steps on, Shift+Enter back, Alt+Enter selects all, Escape closes", () => {
  assertEquals(fieldKey(key("Enter")), { command: "app.find.next", input: {} });
  assertEquals(fieldKey(key("Enter", { shiftKey: true })), {
    command: "app.find.previous",
    input: {},
  });
  assertEquals(fieldKey(key("Enter", { altKey: true })), {
    command: "app.find.select_all",
    input: {},
  });
  assertEquals(fieldKey(key("Escape")), { command: "app.find.close", input: {} });
});

Deno.test("fieldKey: other keys, a press already taken, a composing press and a chord are not its", () => {
  assertEquals(fieldKey(key("a")), null);
  assertEquals(fieldKey(key("")), null);
  assertEquals(fieldKey(key("Enter", { defaultPrevented: true })), null);
  assertEquals(fieldKey({ ...key("Enter"), nativeEvent: { isComposing: true } }), null);
  assertEquals(fieldKey({ ...key("Escape"), nativeEvent: { isComposing: true } }), null);
  assertEquals(fieldKey(key("Enter", { ctrlKey: true })), null);
  assertEquals(fieldKey(key("Enter", { metaKey: true })), null);
});

Deno.test("replaceKey: Enter replaces once, Ctrl+Enter replaces all, Escape closes", () => {
  assertEquals(replaceKey(key("Enter")), { command: "app.find.replace", input: {} });
  assertEquals(replaceKey(key("Enter", { ctrlKey: true })), {
    command: "app.find.replace_all",
    input: {},
  });
  assertEquals(replaceKey(key("Enter", { metaKey: true })), {
    command: "app.find.replace_all",
    input: {},
  });
  assertEquals(replaceKey(key("Escape")), { command: "app.find.close", input: {} });
});

Deno.test("replaceKey: other keys, Shift or Alt with Enter, a taken press and a composing press are not its", () => {
  assertEquals(replaceKey(key("a")), null);
  assertEquals(replaceKey(key("Enter", { shiftKey: true })), null);
  assertEquals(replaceKey(key("Enter", { altKey: true })), null);
  assertEquals(replaceKey(key("Enter", { defaultPrevented: true })), null);
  assertEquals(replaceKey({ ...key("Enter"), nativeEvent: { isComposing: true } }), null);
  assertEquals(replaceKey({ ...key("Escape"), nativeEvent: { isComposing: true } }), null);
});

Deno.test("replaceOutcome: nothing before a replace, then what changed and what was left", () => {
  assertEquals(replaceOutcome(BASE), "");
  const outcome = {
    replaced: { occurrences: 3, items: 2, skipped: 1 },
    skipped: [{
      id: "n1",
      kind: "note",
      reason: "locked" as const,
      by: { kind: "person" as const, name: "Ana" },
    }],
  };
  assertEquals(
    replaceOutcome({ ...BASE, outcome }),
    "Replaced 3 times in 2 items. Left alone: a note locked by Ana.",
  );
});

Deno.test("findNote: an encrypted vault's saved index being off is said calmly, after the reading note", () => {
  const off =
    "Your files are safe. Search is not saving its index for this vault, so it builds it again at each start";
  assertEquals(findNote(view(2, 0, 2, { savedIndexOff: true })), off);
  assertEquals(findNote(view(0, null, 0, { savedIndexOff: true })), off);
  // The reading note comes first while boards are still being read; a hidden frame, before both.
  assertEquals(
    findNote(view(2, 0, 2, { savedIndexOff: true, indexing: true })),
    "Still indexing: results may be incomplete",
  );
  const hidden = {
    ...view(1, 0, 1, { savedIndexOff: true }),
    matches: [{ id: "n0", kind: "note", hidden: true }],
  };
  assertEquals(findNote(hidden), "In a hidden frame");
  assertEquals(findNote(view(2, 0, 2, { savedIndexOff: false })), "");
});

Deno.test("find bar: the bar is the kit's FindBar island, on the one material, never a glass surface (V67)", () => {
  // The kit's class carries the material, radius-island, island-padding and island-size (V67).
  assertStringIncludes(FIND_ISLAND, "nui-find-bar");
  assert(!/nui-surface|glass/.test(FIND_ISLAND), "not a glass surface of its own");
  // Its rows stack under the field over the kit's one row, by plain utilities (ADR-0443).
  assertStringIncludes(FIND_ISLAND, "flex-col");
  assert(!FIND_ISLAND.includes("!") && !FIND_ROW.includes("!"), "no important utilities");
  // Every length is a kit token.
  for (const classes of [FIND_ISLAND, FIND_ROW]) {
    for (const length of classes.match(/\[[^\]]+\]/g) ?? []) assertStringIncludes(length, "var(--");
  }
});

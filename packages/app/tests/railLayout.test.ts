/**
 * @module
 * The rail's layout (#207): the default, resolving a stored layout against the slots there are,
 * pinning, unpinning, reordering, moving and dropping, the limits and refusals, and keeping the
 * layout in storage with a version, falling back to the default rail on anything corrupt while
 * keeping the unreadable text aside. Hostile input (prototype words, oversized lists, look-alike
 * ids, non-text ids) is refused or dropped, never a crash.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  defaultLayout,
  FIXED_SLOT,
  MAX_PINNED,
  movedTo,
  moveTool,
  pinnedSlots,
  pinTool,
  RAIL_LAYOUT_KEY,
  RAIL_LAYOUT_REJECTED_KEY,
  RAIL_LAYOUT_VERSION,
  readLayout,
  reorderTools,
  resolveLayout,
  unpinTool,
  writeLayout,
} from "../src/railLayout.ts";

const SLOTS = ["select", "sticky", "shape", "frame", "line", "comment", "more"];

/**
 * What a fresh rail pins among those slots: the reference whiteboard's seven in order, the others
 * left to the panel.
 */
const DEFAULT = ["select", "sticky", "shape", "frame", "comment"];

/**
 * A storage held in a map.
 */
function memory(initial: Record<string, string> = {}) {
  const kept = new Map(Object.entries(initial));
  return {
    kept,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
}

Deno.test("rail layout: a fresh rail pins the reference whiteboard's seven tools in order, the others are left to the panel", () => {
  assertEquals(defaultLayout(SLOTS), DEFAULT);
  // All seven, in the reference whiteboard's order, when every one is offered.
  const all = [
    "select",
    "note",
    "sticky",
    "textBlock",
    "shape",
    "stroke",
    "frame",
    "comment",
    "mermaid",
  ];
  assertEquals(defaultLayout(all), [
    "select",
    "sticky",
    "textBlock",
    "shape",
    "stroke",
    "frame",
    "comment",
  ]);
  // A tool that is not offered leaves no gap, and nothing is pinned for a vault with no tools.
  assertEquals(defaultLayout(["select", "comment"]), ["select", "comment"]);
  assertEquals(defaultLayout([]), []);
});

Deno.test("rail layout: resolving drops unknown and repeated ids and puts Select first", () => {
  assertEquals(
    resolveLayout(["frame", "ghost", "sticky", "frame", "select"], SLOTS),
    ["select", "frame", "sticky"],
  );
  assertEquals(resolveLayout([], SLOTS), ["select"]);
});

Deno.test("rail layout: anything that is not a list reads as the default rail", () => {
  for (const stored of [null, undefined, "frame", 7, { 0: "frame" }, true]) {
    assertEquals(resolveLayout(stored, SLOTS), DEFAULT);
  }
});

Deno.test("rail layout: ids that are not text or are prototype words are dropped", () => {
  const stored = [...PROTOTYPE_WORDS, 1, null, {}, ["frame"], "FRAME", "frame​", "fгame"];
  assertEquals(resolveLayout(stored, SLOTS), ["select"]);
});

Deno.test("rail layout: a stored list is held to MAX_PINNED", () => {
  const many = Array.from({ length: 5_000 }, (_, at) => `tool${at}`);
  const slots = ["select", ...many];
  assertEquals(resolveLayout(many, slots).length, MAX_PINNED);
});

Deno.test("rail layout: pinning adds a tool at the end of the rail", () => {
  const start = ["select", "sticky"];
  assertEquals(pinTool(start, "frame", SLOTS), { ok: true, layout: ["select", "sticky", "frame"] });
});

Deno.test("rail layout: pinning refuses a repeat, an unknown tool and a full rail", () => {
  assertEquals(pinTool(["select", "sticky"], "sticky", SLOTS), {
    ok: false,
    refusal: "already_pinned",
  });
  for (const id of ["ghost", "", 3, null, undefined, {}, ...PROTOTYPE_WORDS]) {
    assertEquals(pinTool(["select"], id, SLOTS), { ok: false, refusal: "unknown" });
  }
  const full = Array.from({ length: MAX_PINNED }, (_, at) => at === 0 ? "select" : `t${at}`);
  assertEquals(pinTool(full, "x", [...full, "x"]), { ok: false, refusal: "too_many" });
});

Deno.test("rail layout: unpinning removes a tool, never Select and Hand", () => {
  assertEquals(unpinTool(["select", "frame", "line"], "frame"), {
    ok: true,
    layout: ["select", "line"],
  });
  assertEquals(unpinTool(["select", "frame"], FIXED_SLOT), { ok: false, refusal: "fixed" });
  assertEquals(unpinTool(["select"], "frame"), { ok: false, refusal: "not_pinned" });
  assertEquals(unpinTool(["select"], 5), { ok: false, refusal: "not_pinned" });
});

Deno.test("rail layout: unpinning and pinning again puts the tool last", () => {
  const unpinned = unpinTool(["select", "frame", "line"], "frame");
  assert(unpinned.ok);
  const back = pinTool(unpinned.layout, "frame", SLOTS);
  assertEquals(back, { ok: true, layout: ["select", "line", "frame"] });
});

Deno.test("rail layout: reordering takes every pinned tool once", () => {
  const start = ["select", "sticky", "frame", "line"];
  assertEquals(reorderTools(start, ["select", "line", "sticky", "frame"], SLOTS), {
    ok: true,
    layout: ["select", "line", "sticky", "frame"],
  });
  // Select and Hand may be left out; it stays first.
  assertEquals(reorderTools(start, ["line", "frame", "sticky"], SLOTS), {
    ok: true,
    layout: ["select", "line", "frame", "sticky"],
  });
});

Deno.test("rail layout: reordering refuses duplicates, unknown ids, a moved Select and lists over 50", () => {
  // Each refusal is named: a repeat, an unknown id, a moved Select, a mismatch and a long list.
  const start = ["select", "sticky", "frame"];
  assertEquals(reorderTools(start, ["select", "sticky", "sticky"], SLOTS), {
    ok: false,
    refusal: "duplicate",
  });
  assertEquals(reorderTools(start, ["select", "sticky", "ghost"], SLOTS), {
    ok: false,
    refusal: "unknown",
  });
  assertEquals(reorderTools(start, ["sticky", "select", "frame"], SLOTS), {
    ok: false,
    refusal: "fixed",
  });
  assertEquals(reorderTools(start, ["select", "sticky"], SLOTS), {
    ok: false,
    refusal: "mismatch",
  });
  assertEquals(reorderTools(start, ["select", "sticky", "frame", "line"], SLOTS), {
    ok: false,
    refusal: "mismatch",
  });
  const long = Array.from({ length: MAX_PINNED + 1 }, (_, at) => `t${at}`);
  assertEquals(reorderTools(start, long, [...SLOTS, ...long]), { ok: false, refusal: "too_many" });
  for (const bad of [null, "sticky", 4, { length: 2 }, undefined]) {
    assertEquals(reorderTools(start, bad, SLOTS), { ok: false, refusal: "mismatch" });
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(reorderTools(start, ["select", word, "frame"], SLOTS), {
      ok: false,
      refusal: "unknown",
    });
  }
});

Deno.test("rail layout: a tool moves up and down and stops at the ends, below Select", () => {
  const start = ["select", "sticky", "frame", "line"];
  assertEquals(moveTool(start, "frame", -1), {
    ok: true,
    layout: ["select", "frame", "sticky", "line"],
  });
  assertEquals(moveTool(start, "frame", 1), {
    ok: true,
    layout: ["select", "sticky", "line", "frame"],
  });
  assertEquals(moveTool(start, "sticky", -1), { ok: true, layout: start });
  assertEquals(moveTool(start, "line", 1), { ok: true, layout: start });
  assertEquals(moveTool(start, "select", 1), { ok: false, refusal: "fixed" });
  assertEquals(moveTool(start, "ghost", 1), { ok: false, refusal: "not_pinned" });
});

Deno.test("rail layout: a drop at a gap puts the tool there", () => {
  const start = ["select", "sticky", "frame", "line"];
  // Gap 1 is just under Select and Hand; the frame moves to the top of the tools.
  assertEquals(movedTo(start, "frame", 1), {
    ok: true,
    layout: ["select", "frame", "sticky", "line"],
  });
  // A gap below the dragged tool counts the tool itself: gap 4 is the end.
  assertEquals(movedTo(start, "sticky", 4), {
    ok: true,
    layout: ["select", "frame", "line", "sticky"],
  });
  // A gap just below the tool leaves it where it is.
  assertEquals(movedTo(start, "frame", 3), { ok: true, layout: start });
  // A gap above Select and a gap past the end are held in range.
  assertEquals(movedTo(start, "line", 0), {
    ok: true,
    layout: ["select", "line", "sticky", "frame"],
  });
  assertEquals(movedTo(start, "sticky", 99), {
    ok: true,
    layout: ["select", "frame", "line", "sticky"],
  });
  assertEquals(movedTo(start, "sticky", Number.NaN), {
    ok: true,
    layout: ["select", "frame", "line", "sticky"],
  });
  assertEquals(movedTo(start, "select", 2), { ok: false, refusal: "fixed" });
  assertEquals(movedTo(start, "ghost", 2), { ok: false, refusal: "not_pinned" });
});

Deno.test("rail layout: kept layouts come back, and a missing one is the default", () => {
  const storage = memory();
  assertEquals(readLayout(storage, SLOTS), { layout: DEFAULT, rejected: false });
  assert(writeLayout(storage, ["select", "frame", "sticky"]));
  assertEquals(
    JSON.parse(storage.kept.get(RAIL_LAYOUT_KEY) ?? "null"),
    { version: RAIL_LAYOUT_VERSION, pinned: ["select", "frame", "sticky"] },
  );
  assertEquals(readLayout(storage, SLOTS), {
    layout: ["select", "frame", "sticky"],
    rejected: false,
  });
});

Deno.test("rail layout: unknown tool ids in the stored layout are dropped", () => {
  const storage = memory({
    [RAIL_LAYOUT_KEY]: JSON.stringify({ version: 1, pinned: ["select", "gone", "frame"] }),
  });
  assertEquals(readLayout(storage, SLOTS).layout, ["select", "frame"]);
});

Deno.test("rail layout: a corrupt or newer file is the default rail and is kept aside", () => {
  const bad = [
    "{not json",
    "null",
    "[]",
    JSON.stringify({ version: 2, pinned: ["select", "frame"] }),
    JSON.stringify({ version: 1, pinned: "frame" }),
    JSON.stringify({ version: 1, pinned: [1, 2] }),
    JSON.stringify({ pinned: ["frame"] }),
    JSON.stringify({ version: 1, pinned: Array.from({ length: 20_000 }, () => "a") }),
  ];
  for (const text of bad) {
    const storage = memory({ [RAIL_LAYOUT_KEY]: text });
    assertEquals(
      readLayout(storage, SLOTS),
      { layout: DEFAULT, rejected: true },
      text.slice(0, 40),
    );
    assertEquals(storage.kept.get(RAIL_LAYOUT_REJECTED_KEY), text);
    // The unreadable file itself is left as it was, for diagnosis.
    assertEquals(storage.kept.get(RAIL_LAYOUT_KEY), text);
  }
});

Deno.test("rail layout: storage that refuses is survived", () => {
  const refusing = {
    getItem: () => {
      throw new DOMException("no storage", "SecurityError");
    },
    setItem: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  assertEquals(readLayout(refusing, SLOTS), { layout: DEFAULT, rejected: false });
  assertEquals(writeLayout(refusing, ["select"]), false);
  assertEquals(writeLayout(null, ["select"]), false);
  assertEquals(readLayout(null, SLOTS), { layout: DEFAULT, rejected: false });
});

Deno.test("rail layout: a slot that went away leaves no gap", () => {
  const slots = [{ id: "select" }, { id: "frame" }, { id: "line" }];
  assertEquals(
    pinnedSlots(slots, ["select", "plugin", "line", "frame"]).map((slot) => slot.id),
    ["select", "line", "frame"],
  );
});

Deno.test("hostile: rail layout throws on a storage fault that is not a refusal", () => {
  const faulty = {
    getItem: () => {
      throw new TypeError("a fault of the page");
    },
    setItem: () => {
      throw new TypeError("a fault of the page");
    },
  };
  assertThrows(() => readLayout(faulty, SLOTS), TypeError, "a fault of the page");
  assertThrows(() => writeLayout(faulty, ["select"]), TypeError, "a fault of the page");
  // Text that is not JSON is still read as the default rail, set aside.
  const kept = new Map<string, string>([[RAIL_LAYOUT_KEY, "{not json"]]);
  const damaged = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  };
  assertEquals(readLayout(damaged, SLOTS), { layout: DEFAULT, rejected: true });
  assertEquals(kept.get(RAIL_LAYOUT_REJECTED_KEY), "{not json");
});

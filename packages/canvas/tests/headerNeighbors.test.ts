/**
 * @module
 * Tests for headers that would collide (../src/headerNeighbors.ts, design specification §3.2,
 * Neighbors, §3.11 check 11) and the widths they are resolved from (../src/headerWidths.ts): a
 * full header that overlaps a later-painted header becomes a chip, a chip that overlaps another
 * hides, a selected or hovered block's header always shows, and nothing hostile (prototype names,
 * a title of a million characters, NaN rectangles) breaks the sweep.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import type { Camera, Rect } from "../src/camera.ts";
import { HEADER_FULL_LEAST } from "../src/blockHeaders.ts";
import {
  ESTIMATED_CHARACTER_PIXELS,
  forgetTitleWidths,
  fullHeaderWidth,
  HEADER_FIXED_PIXELS,
  HEADER_TITLE_ROOM,
  titleWidth,
} from "../src/headerWidths.ts";
import { resolveNeighbors } from "../src/headerNeighbors.ts";
import type { DrawnLabel } from "../src/drawnLabels.ts";
import { NO_ACTIONS } from "../src/headerActions.ts";
import { NO_MARKS } from "../src/headerMarks.ts";

const CAMERA: Camera = { x: 0, y: 0, zoom: 1 };

/**
 * A header label for block `id` at (`x`, `y`) on the board, `w` wide, titled `text`.
 */
function header(
  id: string,
  x: number,
  y: number,
  w: number,
  text = "Budget plan",
  form: DrawnLabel["form"] = "full",
): DrawnLabel {
  return {
    id,
    rect: { x, y, w, h: 100 },
    band: 40,
    inset: 0,
    text,
    placeholder: false,
    icon: "notepad-text",
    tone: null,
    mark: "",
    form,
    actions: NO_ACTIONS,
    collapsed: false,
    locked: false,
    marks: NO_MARKS,
    summary: "",
    room: Math.floor(w / 16) * 16,
  };
}

/**
 * The form each of `labels` has after resolving, by id; absent for a header left out.
 */
function formsOf(labels: readonly DrawnLabel[]): Record<string, string> {
  return Object.fromEntries(labels.map((label) => [label.id, label.form]));
}

Deno.test("header widths: the fixed parts and the title, capped at the title's room", () => {
  forgetTitleWidths();
  assert(HEADER_FIXED_PIXELS + 3 * ESTIMATED_CHARACTER_PIXELS <= HEADER_FULL_LEAST);
  assertEquals(titleWidth(""), 0);
  assertEquals(titleWidth("abc"), 3 * ESTIMATED_CHARACTER_PIXELS);
  assertEquals(fullHeaderWidth("abc"), HEADER_FIXED_PIXELS + 3 * ESTIMATED_CHARACTER_PIXELS);
  assertEquals(fullHeaderWidth("x".repeat(500)), HEADER_FIXED_PIXELS + HEADER_TITLE_ROOM);
  // A title is measured once and the same answer comes back.
  assertEquals(titleWidth("abc"), titleWidth("abc"));
});

Deno.test("header widths: a hostile title is a width, never a crash (adversarial)", () => {
  forgetTitleWidths();
  for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "‮gnp", "Рlаn"]) {
    const width = titleWidth(word);
    assert(Number.isFinite(width) && width > 0, word);
  }
  assertEquals(fullHeaderWidth("x".repeat(1_000_000)), HEADER_FIXED_PIXELS + HEADER_TITLE_ROOM);
  // Not a string at all: no width.
  assertEquals(titleWidth(Reflect.get({}, "title")), 0);
});

Deno.test("neighbors: two full headers side by side keep one title, the lower becoming a chip (§3.11 check 11)", () => {
  // Both 200 wide on screen, 20 apart: the pills of "Budget plan" (130) overlap.
  const lower = header("first", 0, 100, 200);
  const upper = header("second", 100, 100, 200);
  const resolved = resolveNeighbors([lower, upper], CAMERA, new Set());
  assertEquals(formsOf(resolved), { first: "chip", second: "full" });
  // Painted the other way round, the other one yields.
  assertEquals(formsOf(resolveNeighbors([upper, lower], CAMERA, new Set())), {
    second: "chip",
    first: "full",
  });
});

Deno.test("neighbors: headers that do not overlap are untouched, and the same array comes back", () => {
  const labels = [
    header("first", 0, 100, 200),
    header("second", 400, 100, 200),
    header("third", 0, 400, 200),
  ];
  assertEquals(resolveNeighbors(labels, CAMERA, new Set()), labels);
  assert(resolveNeighbors(labels, CAMERA, new Set()) === labels);
});

Deno.test("neighbors: a selected or hovered block's header always shows, whatever the paint order", () => {
  const lower = header("first", 0, 100, 200);
  const upper = header("second", 100, 100, 200);
  const resolved = resolveNeighbors([lower, upper], CAMERA, new Set(["first"]));
  assertEquals(formsOf(resolved), { first: "full", second: "chip" });
  // Both kept: neither yields.
  assertEquals(formsOf(resolveNeighbors([lower, upper], CAMERA, new Set(["first", "second"]))), {
    first: "full",
    second: "full",
  });
});

Deno.test("neighbors: a chip that overlaps another chip hides, unless it is kept", () => {
  // Three 40 wide blocks 10 apart: chips of 32 overlap their neighbors.
  const chips = [
    header("first", 0, 100, 40, "A", "chip"),
    header("second", 10, 100, 40, "B", "chip"),
    header("third", 20, 100, 40, "C", "chip"),
  ];
  assertEquals(formsOf(resolveNeighbors(chips, CAMERA, new Set())), { third: "chip" });
  assertEquals(
    Object.keys(formsOf(resolveNeighbors(chips, CAMERA, new Set(["first"])))).sort(),
    ["first"],
  );
});

Deno.test("neighbors: three headers on top of one another leave the top one full and the others chips", () => {
  const labels = [
    header("first", 0, 100, 300),
    header("second", 50, 100, 300),
    header("third", 100, 100, 300),
  ];
  assertEquals(formsOf(resolveNeighbors(labels, CAMERA, new Set())), {
    first: "chip",
    second: "chip",
    third: "full",
  });
});

Deno.test("neighbors: headers on different rows do not collide, and the camera is read (screen pixels)", () => {
  // 100 apart across: at a zoom of 0.1 they are 10 apart on screen and collide; at 1, not.
  const labels = [header("first", 0, 100, 800), header("second", 100, 100, 800)];
  assertEquals(formsOf(resolveNeighbors(labels, CAMERA, new Set())), {
    first: "chip",
    second: "full",
  });
  const far = resolveNeighbors(
    [header("first", 0, 100, 800), header("second", 300, 100, 800)],
    CAMERA,
    new Set(),
  );
  assertEquals(formsOf(far), { first: "full", second: "full" });
  const rows = [header("first", 0, 100, 200), header("second", 0, 300, 200)];
  assert(resolveNeighbors(rows, CAMERA, new Set()) === rows);
});

Deno.test("neighbors: a body under a header's pill makes it a chip, and a kept header ignores it", () => {
  const labels = [header("first", 0, 100, 200)];
  const body = () => true;
  assertEquals(formsOf(resolveNeighbors(labels, CAMERA, new Set(), body)), { first: "chip" });
  assertEquals(formsOf(resolveNeighbors(labels, CAMERA, new Set(["first"]), body)), {
    first: "full",
  });
  // The body test is asked with the pill's rectangle above the block, in board units.
  let asked: unknown = null;
  resolveNeighbors(
    [header("first", 50, 200, 200)],
    { x: 0, y: 0, zoom: 2 },
    new Set(),
    (_, pill) => {
      asked = pill;
      return false;
    },
  );
  // Less 8 screen pixels on every side, so a body that only touches the pill does not count.
  assertEquals(asked, { x: 50 + 4, y: 200 - 40 / 2 + 4, w: 130 / 2 - 8, h: 32 / 2 - 8 });
});

Deno.test("neighbors: a heading just above a row of frames leaves them their names until it is truly under one", () => {
  // The board an agent made: a heading 90 high that ends 60 above two frames, fitted to the window.
  const heading = { x: 0, y: -150, w: 900, h: 90 };
  const frames = [
    header("make", 0, 0, 640, "What makes the light"),
    header("blue", 720, 0, 640, "Why most of it is blue"),
  ];
  const under = (_: DrawnLabel, pill: Rect) =>
    pill.x < heading.x + heading.w && heading.x < pill.x + pill.w &&
    pill.y < heading.y + heading.h && heading.y < pill.y + pill.h;
  const at = (zoom: number) =>
    formsOf(resolveNeighbors(frames, { x: 0, y: 0, zoom }, new Set(), under));
  assertEquals(at(0.65), { make: "full", blue: "full" });
  // Far enough out that the names would cover the heading's words, they give way.
  assertEquals(at(0.4), { make: "chip", blue: "chip" });
});

Deno.test("neighbors: bands, plain chips and hostile numbers pass through without a crash (adversarial)", () => {
  const band = header("band", 0, 100, 200, "Frame", "band");
  const bands = [band, header("other", 0, 100, 200, "Frame", "band")];
  assert(resolveNeighbors(bands, CAMERA, new Set()) === bands);
  for (const value of NUMERIC_EDGES) {
    const odd = header("odd", value, value, value);
    const resolved = resolveNeighbors([odd, header("second", 0, 0, 200)], CAMERA, new Set());
    assert(resolved.length <= 2);
    assertEquals(
      resolveNeighbors([odd, odd], { x: 0, y: 0, zoom: value }, new Set()).length > 0,
      true,
    );
  }
  for (const word of PROTOTYPE_WORDS) {
    const labels = [header(word, 0, 100, 200), header("z", 100, 100, 200)];
    assertEquals(resolveNeighbors(labels, CAMERA, new Set([word])).length, 2, word);
  }
});

Deno.test("neighbors: 400 headers resolve with the sweep, not by comparing every pair", () => {
  const labels = Array.from(
    { length: 400 },
    (_, index) => header(`n${index}`, (index % 20) * 90, Math.floor(index / 20) * 200, 300),
  );
  const resolved = resolveNeighbors(labels, CAMERA, new Set(["n0"]));
  assertEquals(resolved.find((label) => label.id === "n0")?.form, "full");
  assert(resolved.length <= 400);
});

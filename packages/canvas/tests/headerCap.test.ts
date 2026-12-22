/**
 * @module
 * The cap on headers drawn at once (../src/headerCap.ts, design specification 3.8, #2682): no more
 * than the cap however many blocks are selected, the hovered block's header first, then the
 * selected blocks', then the others in order; bands always stay; under the cap nothing changes
 * and the same array comes back; and hostile caps and ids never break it.
 */
import { assertEquals, assertStrictEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { MAXIMUM_HEADERS } from "../src/blockHeaders.ts";
import type { DrawnLabel } from "../src/drawnLabels.ts";
import { NO_ACTIONS } from "../src/headerActions.ts";
import { NO_MARKS } from "../src/headerMarks.ts";
import { capHeaders } from "../src/headerCap.ts";

/**
 * A label for block `id`: a header, or a frame's band.
 */
function label(id: string, form: DrawnLabel["form"] = "full"): DrawnLabel {
  return {
    id,
    rect: { x: 0, y: 0, w: 200, h: 100 },
    band: 40,
    inset: 0,
    text: id,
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
    room: 192,
  };
}

/**
 * Labels `n0` to `n<count - 1>`.
 */
function notes(count: number): DrawnLabel[] {
  return Array.from({ length: count }, (_, at) => label(`n${at}`));
}

const NONE: ReadonlySet<string> = new Set();

Deno.test("header cap: under the cap the same array comes back, whatever is selected", () => {
  const labels = notes(MAXIMUM_HEADERS);
  assertStrictEquals(capHeaders(labels, NONE, NONE), labels);
  assertStrictEquals(capHeaders(labels, new Set(["n1", "n2"]), NONE), labels);
});

Deno.test("header cap: eight thousand selected notes draw at most the cap, not eight thousand", () => {
  const labels = notes(8_000);
  const everyone = new Set(labels.map((one) => one.id));
  const capped = capHeaders(labels, everyone, NONE);
  assertEquals(capped.length, MAXIMUM_HEADERS);
  // They are the first in the order given, since all are selected.
  assertEquals(capped[0]?.id, "n0");
  assertEquals(capped.at(-1)?.id, `n${MAXIMUM_HEADERS - 1}`);
});

Deno.test("header cap: the hovered header first, then the selected, then the rest; bands always stay", () => {
  const labels = [label("band-a", "band"), ...notes(1_000), label("band-b", "band")];
  // Selected: every even note from 600 up, 200 of them, the last of which is hovered.
  const selected = new Set(
    notes(1_000).filter((_, at) => at >= 600 && at % 2 === 0).map((one) => one.id),
  );
  const capped = capHeaders(labels, selected, new Set(["n998"]));
  const ids = new Set(capped.map((one) => one.id));
  assertEquals(ids.has("band-a") && ids.has("band-b"), true, "bands stay");
  assertEquals(capped.length - 2, MAXIMUM_HEADERS, "the cap holds beside the two bands");
  assertEquals([...selected].every((id) => ids.has(id)), true, "every selected header fits");
  // The rest fill what is left in the order given: the first notes.
  assertEquals(ids.has("n0") && ids.has("n1"), true);
  // The labels keep the order they came in.
  assertEquals(
    capped.map((one) => labels.indexOf(one)),
    capped.map((one) => labels.indexOf(one)).sort((first, second) => first - second),
  );
  // With more selected than the cap, the hovered one is still kept, whatever its place.
  const crowded = new Set(notes(1_000).map((one) => one.id));
  assertEquals(
    capHeaders(notes(1_000), crowded, new Set(["n999"])).some((one) => one.id === "n999"),
    true,
  );
});

Deno.test("header cap: a smaller cap, and a cap that is no number above 0", () => {
  const labels = notes(10);
  assertEquals(capHeaders(labels, NONE, NONE, 3).length, 3);
  assertEquals(capHeaders(labels, NONE, NONE, 3.9).length, 3);
  for (const most of [0, -1, Number.NaN, -Infinity]) {
    assertEquals(capHeaders(labels, NONE, NONE, most), [], String(most));
  }
  // Bands alone are never cut, even with a cap of nothing.
  assertEquals(capHeaders([label("b", "band")], NONE, NONE, 0).length, 1);
  for (const most of NUMERIC_EDGES) capHeaders(labels, NONE, NONE, most);
});

Deno.test("header cap: hostile: ids named like inherited properties and an empty list are only ids", () => {
  assertEquals(capHeaders([], NONE, NONE), []);
  const labels = PROTOTYPE_WORDS.map((word) => label(word));
  const capped = capHeaders(labels, new Set(PROTOTYPE_WORDS), new Set(PROTOTYPE_WORDS), 2);
  assertEquals(capped.length, 2);
  assertEquals(new Set(capped.map((one) => one.id)).size, 2);
});

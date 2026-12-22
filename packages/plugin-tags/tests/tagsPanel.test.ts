/**
 * @module
 * The tags plugin's popover (#231, ADR-0123): the checklist's rows,
 * checked when every selected sticky carries a tag and Some when part do, with a row to make a new
 * name and none for a name a tag already reads as or the board would refuse; the names the board
 * takes and the next tag's color, with the catalog's English.
 */
import "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { Tag } from "@notorious/protocol";
import { carriedBy, isTagName, nextTagColor, TAG_COLOR_CYCLE, tagRows } from "../src/tagsPanel.tsx";

/**
 * The board's tags, in the board's order.
 */
const TAGS: readonly Tag[] = [
  { id: "t2", name: "Risk", color: "red" },
  { id: "t1", name: "Idea", color: "green" },
  { id: "t3", name: "Blocked", color: "gray" },
];

/**
 * A field of a menu row, which may be a plain string.
 */
function field(row: unknown, key: string): unknown {
  return typeof row === "object" && row !== null ? Reflect.get(row, key) : undefined;
}

Deno.test("tags popover: checked when all carry a tag, Some when part do, a row to make one", () => {
  const target = { ids: ["a", "b"], carried: [["t2", "t1"], ["t2"]] };
  assertEquals([carriedBy(target, "t2"), carriedBy(target, "t1"), carriedBy(target, "t3")], [
    "all",
    "some",
    "none",
  ]);
  const rows = tagRows(TAGS, target, "");
  assertEquals(
    rows.map((row) => [field(row, "label"), field(row, "checked"), field(row, "hint")]),
    [
      ["Risk", true, undefined],
      ["Idea", false, "Some"],
      ["Blocked", false, undefined],
    ],
  );
  assertEquals(tagRows(TAGS, target, "ris").map((row) => field(row, "label")), [
    'Create "ris"',
    "Risk",
  ]);
  assertEquals(field(tagRows(TAGS, target, "Launch")[0], "label"), 'Create "Launch"');
  // A name a tag reads as, in any case or look-alike, makes nothing new.
  for (const taken of ["RISK", "Rіsk"]) {
    assert(!tagRows(TAGS, target, taken).some((row) => field(row, "value") === "create"), taken);
  }
  // A name the board would refuse makes nothing.
  for (const bad of ["x".repeat(61), "Ri‮sk"]) {
    assert(!tagRows(TAGS, target, bad).some((row) => field(row, "value") === "create"), bad);
  }
  assertEquals(field(tagRows([], target, "")[0], "label"), "No tags yet");
});

Deno.test("tags popover: names the board takes, and each new tag the next color", () => {
  assertEquals([isTagName("Risk"), isTagName(""), isTagName(" Risk"), isTagName("x".repeat(61))], [
    true,
    false,
    false,
    false,
  ]);
  assertEquals(nextTagColor([]), TAG_COLOR_CYCLE[0]);
  assertEquals(nextTagColor(TAGS), TAG_COLOR_CYCLE[3]);
  const many = Array.from({ length: TAG_COLOR_CYCLE.length }, (_, index) => ({
    id: `t${index}`,
    name: `T${index}`,
    color: "gray",
  }));
  assertEquals(nextTagColor(many), TAG_COLOR_CYCLE[0], "the cycle starts again");
});

Deno.test("tag rows name their checks and the create row with the person's words", () => {
  assertEquals(carriedBy({ ids: ["a"], carried: [[]] }, "t"), "none");
  const rows = tagRows([], { ids: ["a"], carried: [[]] }, "Ideas");
  const labels = rows.map((row) => field(row, "label"));
  assertEquals(labels, ['Create "Ideas"']);
  assertEquals(
    tagRows([], { ids: ["a"], carried: [[]] }, "").map((row) => field(row, "label")),
    ["No tags yet"],
  );
});

Deno.test("hostile: tags named like inherited properties are rows like any other", () => {
  const tags = PROTOTYPE_WORDS.map((name, at): Tag => ({ id: `t${at}`, name, color: "gray" }));
  const target = { ids: ["a"], carried: [["t0"]] };
  const rows = tagRows(tags, target, "");
  assertEquals(rows.map((row) => field(row, "label")), [...PROTOTYPE_WORDS]);
  assertEquals(field(rows[0], "checked"), true);
  assertEquals(carriedBy(target, "__proto__"), "none");
});

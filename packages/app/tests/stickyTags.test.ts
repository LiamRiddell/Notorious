/**
 * @module
 * Tests of tags on the page (#231, ADR-0123): the board's tags kept in name order and each tagged
 * block drawn with chips shared by every block carrying the same tags; chips made again when a tag
 * changes; tags the board no longer has drawn as nothing; Filter's rows for tags some but not all
 * of the selection carries. The board's tags are the core's, drawn whether the tags plugin is on
 * or off; the tags popover is the plugin's (`packages/plugin-tags/tests/tagsPanel.test.ts`), and
 * the sticky's room for its row the stickies plugin's
 * (`packages/plugin-stickies/tests/stickyTagRoom.test.ts`).
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import type { Tag } from "@notorious/protocol";
import { TagDirectory } from "../src/tagLook.ts";
import { filterRows, selectionTags } from "../src/blocks/selectionFilter.ts";

/**
 * The board's tags, out of order.
 */
const TAGS: readonly Tag[] = [
  { id: "t2", name: "Risk", color: "red" },
  { id: "t1", name: "Idea", color: "green" },
  { id: "t3", name: "Blocked", color: "gray" },
];

/**
 * A sticky carrying `tags`.
 */
function sticky(id: string, tags?: readonly string[]): SceneBlock {
  return {
    id,
    kind: "sticky",
    x: 0,
    y: 0,
    w: 240,
    h: 240,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(tags === undefined ? {} : { tags }),
  };
}

Deno.test("tag looks: chips in name order, shared by blocks carrying the same tags", () => {
  const directory = new TagDirectory();
  directory.set(TAGS);
  assertEquals(directory.tags.map((tag) => tag.name), ["Blocked", "Idea", "Risk"]);
  const [one, two, none] = directory.decorate([
    sticky("a", ["t2", "t1"]),
    sticky("b", ["t2", "t1"]),
    sticky("c"),
  ]);
  assertEquals(one?.chips?.map((chip) => chip.name), ["Idea", "Risk"]);
  assert(one?.chips === two?.chips, "one list for both");
  assertEquals(none?.chips, undefined);
  // A block list with no tags at all comes back as it was.
  const plain = [sticky("d")];
  assert(directory.decorate(plain) === plain);
});

Deno.test("tag looks: a renamed tag makes new chips; a tag gone draws as nothing", () => {
  const directory = new TagDirectory();
  directory.set(TAGS);
  const before = directory.decorate([sticky("a", ["t2"])])[0]?.chips;
  directory.set(TAGS.map((tag) => tag.id === "t2" ? { ...tag, name: "Hazard" } : tag));
  const after = directory.decorate([sticky("a", ["t2"])])[0]?.chips;
  assert(before !== after, "new chips");
  assertEquals(after?.map((chip) => chip.name), ["Hazard"]);
  directory.set(TAGS.filter((tag) => tag.id !== "t2"));
  assertEquals(directory.decorate([sticky("a", ["t2", "gone"])])[0]?.chips, undefined);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(directory.decorate([sticky("a", [word])])[0]?.chips, undefined, word);
  }
});

Deno.test("filter: a row for each tag some but not all of the selection carries", () => {
  const directory = new TagDirectory();
  directory.set(TAGS);
  const blocks = directory.decorate([
    sticky("a", ["t2", "t1"]),
    sticky("b", ["t2"]),
    sticky("c"),
  ]);
  assertEquals(selectionTags(blocks).map((tag) => [tag.name, tag.count]), [
    ["Idea", 1],
    ["Risk", 2],
  ]);
  // Carried by every block, a tag filters nothing away.
  assertEquals(selectionTags(blocks.slice(0, 2)).map((tag) => tag.name), ["Idea"]);
  const rows = filterRows([{ kind: "sticky", count: 3 }], selectionTags(blocks));
  assertEquals(rows.map((row) => [row.label, row.does]), [
    ["Tagged Idea 1", { command: "board.selection.filter", input: { tag: "t1" } }],
    ["Tagged Risk 2", { command: "board.selection.filter", input: { tag: "t2" } }],
  ]);
});

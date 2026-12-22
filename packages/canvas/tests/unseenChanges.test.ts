/**
 * @module
 * The activity dot's marks (ADR-0166, #784): a collapsed card someone else edited is marked until
 * the person selects it, expands it or it goes; a card someone else only collapses, moves or
 * restyles, a new card, or one the person is looking at is never marked. The marks stay bounded
 * and read hostile ids as ids. The card layer reuses a card only while its mark is the same.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  editedWhileCollapsed,
  MOST_UNSEEN,
  type UnseenCard,
  UnseenChanges,
} from "../src/unseenChanges.ts";
import { type DrawnCard, reuseCard } from "../src/cardLayer.ts";
import type { SceneBlock } from "../src/blockSprite/spriteTypes.ts";
import { NO_STYLE, type TableData } from "@notorious/model/blocks";

/**
 * A card with its defaults filled in.
 */
function card(id: string, fields: Partial<UnseenCard> = {}): UnseenCard {
  return { id, collapsed: true, title: "Costs", text: "rent = 1200", ...fields };
}

const NOBODY_LOOKING = () => false;

Deno.test("unseen changes: only a title or text edited while folded counts as an edit", () => {
  const before = new Map([
    ["edited", card("edited")],
    ["retitled", card("retitled")],
    ["moved", card("moved")],
    ["opened", card("opened", { collapsed: false })],
  ]);
  const changed = [
    card("edited", { text: "rent = 1300" }),
    card("retitled", { title: "Rent" }),
    card("moved"),
    card("opened", { text: "new" }),
    card("new", { text: "fresh" }),
  ];
  const others = ["edited", "retitled", "moved", "opened", "new"];
  assertEquals(editedWhileCollapsed((id) => before.get(id), changed, others), [
    "edited",
    "retitled",
  ]);
  assertEquals(editedWhileCollapsed((id) => before.get(id), changed, []), []);
  // Named by someone else but not in the change: nothing to compare, so no edit.
  assertEquals(editedWhileCollapsed((id) => before.get(id), [], ["edited"]), []);
});

Deno.test("unseen changes: an edit by someone else marks a folded card until the person selects it", () => {
  const unseen = new UnseenChanges();
  assertEquals(unseen.heard([card("a")], ["a"], NOBODY_LOOKING), true);
  assert(unseen.has("a"));
  // Heard again, nothing changes.
  assertEquals(unseen.heard([card("a")], ["a"], NOBODY_LOOKING), false);
  assertEquals(unseen.looked(["a"]), true);
  assertEquals(unseen.has("a"), false);
  assertEquals(unseen.looked(["a"]), false, "a card not marked has nothing to lose");
});

Deno.test("unseen changes: a card the person is looking at, or an open one, is never marked", () => {
  const unseen = new UnseenChanges();
  assertEquals(unseen.heard([card("a")], ["a"], (id) => id === "a"), false);
  assertEquals(unseen.heard([card("b", { collapsed: false })], ["b"], NOBODY_LOOKING), false);
  // Named by someone else but not in the change: no state to read, so not marked.
  assertEquals(unseen.heard([], ["c"], NOBODY_LOOKING), false);
  assertEquals(unseen.size, 0);
});

Deno.test("unseen changes: expanding a marked card clears its mark, by anyone", () => {
  const unseen = new UnseenChanges();
  unseen.heard([card("a"), card("b")], ["a", "b"], NOBODY_LOOKING);
  // Expanded by the person's own change, which names no one else.
  assertEquals(unseen.heard([card("a", { collapsed: false })], [], NOBODY_LOOKING), true);
  assertEquals([unseen.has("a"), unseen.has("b")], [false, true]);
  unseen.clear();
  assertEquals(unseen.size, 0);
});

Deno.test("unseen changes: a flood of edits marks at most MOST_UNSEEN cards", () => {
  const unseen = new UnseenChanges();
  const cards = Array.from({ length: MOST_UNSEEN + 500 }, (_, index) => card(`n${index}`));
  const started = performance.now();
  unseen.heard(cards, cards.map((one) => one.id), NOBODY_LOOKING);
  assertEquals(unseen.size, MOST_UNSEEN);
  assertFasterThan(performance.now() - started, 200, "linear in the change");
});

Deno.test("unseen changes: prototype words and look-alike text are only ids", async () => {
  await expectPrototypeUntouched(() => {
    const unseen = new UnseenChanges();
    const ids = [...PROTOTYPE_WORDS, ...TEXT_EDGES];
    unseen.heard(ids.map((id) => card(id)), ids, NOBODY_LOOKING);
    assertEquals(unseen.size, new Set(ids).size);
    assert(unseen.has("__proto__") && unseen.has("constructor"));
    unseen.looked(ids);
    assertEquals(unseen.size, 0);
  });
});

/**
 * One list of no results, so cards compare alike.
 */
const NO_RESULTS: DrawnCard["results"] = [];

/**
 * A drawn note card.
 */
function drawn(fields: Partial<DrawnCard> = {}): DrawnCard {
  const block: SceneBlock = {
    id: "n",
    kind: "note",
    x: 0,
    y: 0,
    w: 320,
    h: 56,
    title: "Costs",
    text: "",
    parent: null,
    collapsed: true,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
  return {
    block,
    rect: { x: 0, y: 0, w: 320, h: 56 },
    results: NO_RESULTS,
    selected: false,
    ...fields,
  };
}

Deno.test("unseen changes: the card layer draws a card again when its mark comes or goes", () => {
  const plain = drawn();
  const marked = drawn({ block: plain.block, activity: true });
  assertEquals(reuseCard(plain, drawn({ block: plain.block })), plain);
  assertEquals(reuseCard(plain, marked), marked);
  assertEquals(reuseCard(marked, drawn({ block: plain.block, activity: true })), marked);
});

/**
 * A table of rows given by their first cell, over one text column.
 */
function table(...names: string[]): TableData {
  return {
    columns: [{ id: "a", name: "A", type: "text", order: "V1" }],
    rows: names.map((name, at) => ({ id: `r${at}`, order: `V${at}`, cells: { a: name } })),
  };
}

Deno.test("unseen changes: a collapsed table's rows and cells are news; how it is shown is not (#1507)", () => {
  const before = new Map([
    ["typed", card("typed", { table: table("Tent") })],
    ["added", card("added", { table: table("Tent") })],
    ["sorted", card("sorted", { table: table("Tent") })],
    ["same", card("same", { table: table("Tent") })],
    ["open", card("open", { collapsed: false, table: table("Tent") })],
  ]);
  const changed = [
    card("typed", { table: table("Stove") }),
    card("added", { table: table("Tent", "Stove") }),
    card("sorted", { table: { ...table("Tent"), view: { layout: "cards" } } }),
    card("same", { table: table("Tent") }),
    card("open", { table: table("Stove") }),
  ];
  const others = ["typed", "added", "sorted", "same", "open"];
  assertEquals(editedWhileCollapsed((id) => before.get(id), changed, others), ["typed", "added"]);
});

Deno.test("unseen changes: a card that gains or loses its table was edited, one that never had it was not", () => {
  const before = new Map([
    ["plain", card("plain")],
    ["became", card("became")],
    ["lost", card("lost", { table: table("Tent") })],
  ]);
  const changed = [
    card("plain"),
    card("became", { table: table("Tent") }),
    card("lost"),
  ];
  assertEquals(
    editedWhileCollapsed((id) => before.get(id), changed, ["plain", "became", "lost"]),
    ["became", "lost"],
  );
});

Deno.test("unseen changes: another writer's edit to a collapsed table of 100,000 cells marks it in a moment", () => {
  const columns = Array.from({ length: 50 }, (_, at) => ({
    id: `c${at}`,
    name: `C${at}`,
    type: "text" as const,
    order: `V${String(at).padStart(3, "0")}`,
  }));
  const cells = Object.fromEntries(columns.map((column) => [column.id, "x"]));
  const rows = Array.from({ length: 2_000 }, (_, at) => ({ id: `r${at}`, order: `V${at}`, cells }));
  const big: TableData = { columns, rows };
  const edited: TableData = {
    columns,
    rows: [...rows.slice(0, -1), { id: "r1999", order: "V1999", cells: { ...cells, c49: "y" } }],
  };
  const started = performance.now();
  const marked = editedWhileCollapsed(
    () => card("big", { table: big }),
    [card("big", { table: edited })],
    ["big"],
  );
  assertEquals(marked, ["big"]);
  assertFasterThan(performance.now() - started, 500, "the time limit");
});

import "#every-plugin-page";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { BLOCK_KINDS, blockDefinition, KIND_ROWS_MOST, NO_STYLE } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { selectionMenu, type SelectionMenuOptions } from "../src/blocks/selectionMenu.ts";
import type { MenuRow } from "../src/blocks/shared/contract.ts";
import { translate } from "../src/language.ts";

/**
 * A block of `kind`, holding text, free or locked in place.
 */
function block(kind: string, id = `b-${kind}`, locked = false): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "Plan",
    text: "Pack a hat",
    parent: null,
    collapsed: false,
    z: "",
    locked,
    lockedBy: null,
    style: NO_STYLE,
  };
}

const OPTIONS: SelectionMenuOptions = { lockedBy: () => undefined, covers: true };

/**
 * The menu's row ids by section, every kind row taken out, and whether each is dimmed.
 */
function sharedIds(menu: ReturnType<typeof selectionMenu>, kind: string): string[][] {
  const own = new Set(blockDefinition(kind)?.interaction.kindRows ?? []);
  return menu.sections
    .map((rows) => rows.filter((row) => !own.has(row.id)).map((row) => row.id))
    .filter((rows) => rows.length > 0);
}

/**
 * The kinds the alpha shows that are blocks on the board.
 */
const KINDS = BLOCK_KINDS.filter((kind) => blockDefinition(kind) !== undefined);

Deno.test("menu rows: every kind's shared rows are the same rows in the same order (rule N1)", () => {
  // A group adds Ungroup to its together group; every other card shares the rest exactly.
  const cards = KINDS.filter((kind) =>
    blockDefinition(kind)?.layer === "card" && blockDefinition(kind)?.fields.members !== true
  );
  const shapes = cards.map((kind) => sharedIds(selectionMenu([], [block(kind)], OPTIONS), kind));
  // Clear content shows only where there is text to clear; everything else is shared.
  const withoutClear = shapes.map((sections) =>
    sections.map((rows) => rows.filter((id) => id !== "clear-content"))
  );
  for (const [index, sections] of withoutClear.entries()) {
    assertEquals(sections, withoutClear[0], cards[index]);
  }
  assertEquals(withoutClear[0], [
    ["copy", "cut", "paste", "copy-link", "copy-image", "duplicate", "delete"],
    ["comment"],
    ["copy-style"],
    ["arrange"],
    ["link-to", "lock", "frame"],
    ["save-template", "export"],
    ["info"],
  ]);
});

Deno.test("menu rows: the kind's own rows come first, at most four, in its declared order", () => {
  const rows: MenuRow[] = [
    "collapse",
    "edit",
    "export-frame",
    "zoom-to-frame",
    "copy-frame-link",
    "select-contents",
  ].map(
    (id) => ({ id, label: id, does: { command: "app.selection.copy", input: {} } }),
  );
  const frame = selectionMenu(rows, [block("frame")], OPTIONS);
  // The rows in the frame's declared order, not the order the instance made them (#1893).
  assertEquals(frame.sections[0]?.map((row) => row.id), [
    "edit",
    "zoom-to-frame",
    "export-frame",
    "copy-frame-link",
  ]);
  // A frame takes no comment, as in the reference whiteboard.
  assertFalse(frame.sections.flat().some((row) => row.id === "comment"));
  const note = selectionMenu(rows, [block("note")], OPTIONS);
  assertEquals(note.sections[0]?.map((row) => row.id), ["collapse"]);
  for (const kind of KINDS) {
    const declared = blockDefinition(kind)?.interaction.kindRows ?? [];
    assert(declared.length <= KIND_ROWS_MOST, kind);
  }
});

Deno.test("menu rows: rows that cannot apply are left out, never dimmed (rule N2)", () => {
  const two = selectionMenu([], [block("note", "a"), block("note", "b")], OPTIONS);
  const ids = two.sections.flat().map((row) => row.id);
  assert(ids.includes("group"), "two blocks group");
  assert(ids.includes("comment"), "a comment on two blocks is pinned to the first (#1834)");
  assertFalse(ids.includes("paste-style"), "nothing to paste before a copy");
  const one = selectionMenu([], [block("note")], { ...OPTIONS, styleCopied: true });
  const oneIds = one.sections.flat().map((row) => row.id);
  assert(oneIds.includes("paste-style"));
  assertFalse(oneIds.includes("group"), "one block does not group");
  const empty = selectionMenu([], [{ ...block("sticky"), text: "", title: "" }], OPTIONS);
  assertFalse(empty.sections.flat().some((row) => row.id === "clear-content"));
  assert(one.sections.flat().some((row) => row.id === "clear-content"));
  assertFalse(one.sections.flat().some((row) => row.disabled !== undefined));
});

Deno.test("menu rows: a locked block shows the same rows, Unlock, and the changing ones dimmed (L3)", () => {
  const free = selectionMenu([], [block("sticky")], OPTIONS);
  const locked = selectionMenu([], [block("sticky", "s", true)], OPTIONS);
  const freeIds = free.sections.flat().map((row) => row.id);
  const lockedIds = locked.sections.flat().map((row) => row.id);
  assertEquals(lockedIds, freeIds.map((id) => id === "lock" ? "unlock" : id));
  const dimmed = locked.sections.flat().filter((row) => row.disabled !== undefined);
  assertEquals(dimmed.map((row) => row.id), [
    "cut",
    "delete",
    "clear-content",
    "arrange",
    "link-to",
    "frame",
  ]);
  assert(dimmed.every((row) => row.disabled === translate("ctx.locked")));
});

Deno.test("menu rows: someone else's hold dims what would change the block, under one notice", () => {
  const menu = selectionMenu([], [block("sticky")], { ...OPTIONS, lockedBy: () => "Sam" });
  assert(menu.notice !== null);
  const copy = menu.sections.flat().find((row) => row.id === "copy");
  assertEquals(copy?.disabled, undefined);
  const remove = menu.sections.flat().find((row) => row.id === "delete");
  assert(remove?.disabled !== undefined);
});

Deno.test("menu rows: hostile kinds and rows never add a row the model does not declare", () => {
  for (const word of PROTOTYPE_WORDS) {
    const rows: MenuRow[] = [{
      id: word,
      label: word,
      does: { command: "app.selection.copy", input: {} },
    }];
    const menu = selectionMenu(rows, [block("note")], OPTIONS);
    assertFalse(menu.sections.flat().some((row) => row.id === word), word);
  }
  assertEquals(selectionMenu([], [], OPTIONS).sections, []);
});

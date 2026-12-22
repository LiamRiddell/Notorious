/**
 * @module
 * The clipboard on every alpha kind (#1813, rules C1 to C5 and A1 to A2 of ADR-0417), through the
 * board actor with every core plugin joined, as the shipped core runs it. For each kind: a copy
 * pasted twice lands centered on each point asked for, a paste in place lands where the block was,
 * Ctrl+D's copy lands on the first free side, and an Alt drag's copy brings the line between the
 * blocks it copies. Each is one change, takes back with one undo exactly, and answers in `created`
 * the copies the writer selects. Copy style and Paste style go across every pair of alpha kinds
 * that share a style field, each one undo step. An agent's `board.clipboard.paste` makes the same
 * blocks as Ctrl+V, and refuses oversized text by name while keeping script-shaped text as words.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import type { Board } from "@notorious/model";
import {
  blockDefinition,
  isBoardColor,
  isStickyColor,
  type StyleDeclarations,
} from "@notorious/model/blocks";
import { type BoardFragment, fragmentOf } from "@notorious/model/fragment";
import { boardFragmentSource, MAX_PASTED_TEXT } from "@notorious/commands";
import { KINDS, LINKED_BOARD, PICTURE, placeOf, seeded } from "./everyKindBoard.ts";

/**
 * The copy of blocks `ids`, as Ctrl+C writes it.
 */
function copyOf(board: Board, ids: readonly string[]): BoardFragment {
  const made = fragmentOf(boardFragmentSource(board), ids, null);
  assert(made.ok, made.ok ? "" : made.message);
  return made.fragment;
}

/**
 * The middle of block `id` on the board.
 */
function middleOf(board: Board, id: string): { readonly x: number; readonly y: number } {
  const block = board.block(id);
  assert(block !== undefined, id);
  return { x: block.x + block.w / 2, y: block.y + block.h / 2 };
}

/**
 * Whether a run took back with one undo leaves the board exactly as `before`.
 */
function undoesTo(seed: ReturnType<typeof seeded>, before: string): boolean {
  return seed.undo() && seed.state() === before;
}

Deno.test("clipboard every kind: Ctrl+V twice lands on each point, one change and one undo each", () => {
  for (const kind of Object.keys(KINDS)) {
    const seed = seeded(kind);
    const fragment = copyOf(seed.board, [seed.id]);
    const point = { x: 900, y: placeOf(kind).y + 900 };
    // The second paste at the same pointer goes 24 units further, as the page steps it.
    for (const [step, at] of [point, { x: point.x + 24, y: point.y + 24 }].entries()) {
      const before = seed.state();
      const answer = seed.run([{ command: "board.blocks.paste", input: { fragment, at } }]);
      assert(answer !== null && answer.type === "done", `${kind} paste ${step}`);
      const [copy, more] = answer.created ?? [];
      assert(copy !== undefined && more === undefined, `${kind}: one copy is selected`);
      assertEquals(seed.board.block(copy)?.kind, kind);
      const middle = middleOf(seed.board, copy);
      assert(
        Math.abs(middle.x - at.x) <= 1 && Math.abs(middle.y - at.y) <= 1,
        `${kind} at ${step}`,
      );
      assert(undoesTo(seed, before), `${kind}: one undo takes paste ${step} back`);
      seed.run([{ command: "board.blocks.paste", input: { fragment, at } }]);
    }
    seed.actor.close();
  }
});

Deno.test("clipboard every kind: Ctrl+Shift+V pastes where the block was copied", () => {
  for (const kind of Object.keys(KINDS)) {
    const seed = seeded(kind);
    const fragment = copyOf(seed.board, [seed.id]);
    const before = seed.state();
    const answer = seed.run([{ command: "board.blocks.paste", input: { fragment } }]);
    const copy = answer?.type === "done" ? answer.created?.[0] : undefined;
    assert(copy !== undefined, kind);
    assertEquals(middleOf(seed.board, copy), middleOf(seed.board, seed.id), kind);
    assert(undoesTo(seed, before), `${kind}: one undo`);
    seed.actor.close();
  }
});

Deno.test("clipboard every kind: Ctrl+D copies onto the first free side, right of the block", () => {
  for (const kind of Object.keys(KINDS)) {
    const seed = seeded(kind);
    const original = seed.board.block(seed.id);
    assert(original !== undefined);
    const before = seed.state();
    const answer = seed.run([{ command: "board.block.duplicate", input: { blocks: [seed.id] } }]);
    const copy = answer?.type === "done" ? answer.created?.[0] : undefined;
    assert(copy !== undefined, kind);
    const placed = seed.board.block(copy);
    // Beside it on the right, the same top, 40 units apart.
    assertEquals(placed?.y, original.y, kind);
    assertEquals(placed?.x, original.x + original.w + 40, kind);
    assert(undoesTo(seed, before), `${kind}: one undo`);
    seed.actor.close();
  }
});

Deno.test("clipboard every kind: an Alt drag's copy brings the line between the blocks it copies", () => {
  for (const kind of Object.keys(KINDS)) {
    const seed = seeded(kind);
    const lines = seed.board.connectors().size;
    const before = seed.state();
    // The drop names the blocks dragged and the offset they moved by.
    const input = { blocks: [seed.id, "s"], offset: { x: 3000, y: 0 } };
    const answer = seed.run([{ command: "board.block.duplicate", input }]);
    const created = answer?.type === "done" ? answer.created ?? [] : [];
    assertEquals(created.length, 2, `${kind}: both copies are selected`);
    assertEquals(seed.board.connectors().size, lines + 1, `${kind}: the line comes too`);
    const [copy] = created;
    assert(copy !== undefined);
    assertEquals(seed.board.block(copy)?.x, (seed.board.block(seed.id)?.x ?? 0) + 3000, kind);
    assert(undoesTo(seed, before), `${kind}: one undo`);
    seed.actor.close();
  }
});

/**
 * A value every one of the declarations allows and none of them holds by default, for one field;
 * undefined when there is none.
 */
function sharedValue(field: string, declarations: readonly StyleDeclarations[]): unknown {
  // The field as each kind declares it, then values of every type to try in turn.
  const each = declarations.map((declared) => Reflect.get(declared, field));
  const candidates = [
    "#336699",
    "light_blue",
    "dark_blue",
    "violet",
    "orange",
    true,
    false,
    ...Array.from({ length: 200 }, (_, at) => at),
    "sans",
    "serif",
    "mono",
    "center",
    "right",
    "bottom",
    "dashed",
    "dotted",
    "circle",
  ];
  return candidates.find((value) =>
    each.every((declared) =>
      allows(declared, value) && Reflect.get(Object(declared), "default") !== value
    )
  );
}

/**
 * Whether a field's declaration allows `value`.
 */
function allows(declared: unknown, value: unknown): boolean {
  const type = Reflect.get(Object(declared), "type");
  if (type === "toggle") return typeof value === "boolean";
  if (type === "choice") {
    const choices: unknown = Reflect.get(Object(declared), "choices");
    return Array.isArray(choices) && choices.includes(value);
  }
  if (type === "number") {
    const [minimum, maximum, step] = ["minimum", "maximum", "step"].map((name) =>
      Number(Reflect.get(Object(declared), name))
    );
    if (typeof value !== "number" || minimum === undefined || maximum === undefined) return false;
    return value >= minimum && value <= maximum &&
      Number.isInteger((value - minimum) / (step ?? 1));
  }
  if (type !== "color" || typeof value !== "string") return false;
  if (value.startsWith("#")) return Reflect.get(Object(declared), "custom") === true;
  const palette = Reflect.get(Object(declared), "palette");
  return palette === "sticky" ? isStickyColor(value) : isBoardColor(value);
}

Deno.test("clipboard every kind: Paste style across every pair sharing a field, one undo each", () => {
  const kinds = Object.keys(KINDS);
  let pairs = 0;
  for (const from of kinds) {
    for (const to of kinds) {
      if (from === to) continue;
      // The style the first kind's copy holds, in the fields both kinds take.
      const declared = [from, to].map((kind) => blockDefinition(kind)?.style ?? {});
      const style = Object.fromEntries(
        Object.keys(declared[0] ?? {}).flatMap((field) => {
          const value = sharedValue(field, declared);
          return value === undefined ? [] : [[field, value]];
        }),
      );
      if (Object.keys(style).length === 0) continue;
      pairs++;
      // Pasted onto the second kind: every shared field taken, and one undo takes it back.
      const seed = seeded(to);
      const before = seed.state();
      const answer = seed.run([{ command: "board.style.paste", input: { ids: [seed.id], style } }]);
      assert(answer !== null, `${from} onto ${to}`);
      const took = seed.board.block(seed.id)?.style ?? {};
      for (const [field, value] of Object.entries(style)) {
        assertEquals(Reflect.get(took, field), value, `${from} onto ${to}: ${field}`);
      }
      assert(undoesTo(seed, before), `${from} onto ${to}: one undo`);
      seed.actor.close();
    }
  }
  assert(pairs >= 20, `${pairs} pairs share a field`);
});

Deno.test("clipboard every kind: an agent's clipboard paste makes what Ctrl+V does, by name", () => {
  const seed = seeded("sticky");
  const at = { x: 9000, y: 9000 };
  const paste = (text: string) =>
    seed.run([{ command: "board.clipboard.paste", input: { text, at } }]);
  // One paragraph is a text block, several or Markdown a note, an address a card.
  const cases: readonly [string, string][] = [
    ["One plain line", "textBlock"],
    ["# Plan\n\nFirst paragraph\n\nSecond", "note"],
    ["https://example.com/page", "linkCard"],
    ['<script>alert("x")</script>', "textBlock"],
  ];
  for (const [text, kind] of cases) {
    const answer = paste(text);
    const made = answer?.type === "done" ? answer.created?.[0] : undefined;
    assert(made !== undefined, text);
    assertEquals(seed.board.block(made)?.kind, kind, text);
    if (text.startsWith("<script>")) assertEquals(seed.board.block(made)?.text, text);
  }
  // Oversized text is refused whole, by name, and changes nothing.
  const before = seed.state();
  assertEquals(paste("x".repeat(MAX_PASTED_TEXT + 1)), null);
  assertEquals(seed.state(), before);
  seed.actor.close();
});

Deno.test("clipboard every kind: a group's members, a board link's board and an image's picture travel", () => {
  for (const kind of ["group", "boardLink", "image"]) {
    const seed = seeded(kind);
    const original = seed.board.block(seed.id);
    assert(original !== undefined, kind);
    // What each original refers to is really there to lose.
    if (kind === "boardLink") assertEquals(original.target, LINKED_BOARD);
    if (kind === "image") assertEquals(original.image?.asset, PICTURE.asset);
    if (kind === "group") {
      assertEquals(
        [...seed.board.blocks().values()].filter((block) => block.parent === "k").length,
        2,
      );
    }
    const fragment = copyOf(seed.board, [seed.id]);
    const at = { x: 900, y: placeOf(kind).y + 900 };
    // Pasted and duplicated, each copy keeps what the original refers to, under new ids.
    for (
      const call of [
        { command: "board.blocks.paste", input: { fragment, at } },
        { command: "board.block.duplicate", input: { blocks: [seed.id] } },
      ]
    ) {
      const answer = seed.run([call]);
      const copy = answer?.type === "done" ? answer.created?.[0] : undefined;
      assert(copy !== undefined && copy !== seed.id, `${kind} ${call.command}`);
      const made = seed.board.block(copy);
      assertEquals(made?.target, original.target, `${kind}: the board it links to`);
      assertEquals(made?.image, original.image, `${kind}: the picture`);
      const members = (id: string) =>
        [...seed.board.blocks().values()].filter((block) => block.parent === id).length;
      assertEquals(members(copy), members(seed.id), `${kind}: the members, inside the copy`);
    }
    seed.actor.close();
  }
});

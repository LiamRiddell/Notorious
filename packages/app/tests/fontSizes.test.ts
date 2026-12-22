/**
 * @module
 * Tests of the selection's type size (#217): what the size box reads as a size, the step the size
 * keys take, the sizes a selected sticky would outgrow and how they are named, a fixed size
 * scaled with a sticky's resize, and Ctrl or Cmd with Shift and the full stop or the comma, read
 * by the key's place, reaching `app.selection.font_size`.
 */
import "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { reshapeBlocks, scaledFixedSize } from "../src/edits.ts";
import {
  blockWords,
  dimOutgrownSizes,
  fontSizeStepCall,
  outgrownBy,
  outgrownReason,
  readFontSize,
  stepSelectionFontSize,
} from "../src/blocks/shared/fontSizes.ts";
import { pressChords } from "../src/keyboard/keyPress.ts";
import { keyBoard, keyPress } from "./keyboardHelpers.ts";

/**
 * A block with its defaults filled in, a sticky unless it says.
 */
function block(fields: Partial<SceneBlock> & Pick<SceneBlock, "id">): SceneBlock {
  return {
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("font size: the box reads a number to a tenth, held from 8 to 288", () => {
  assertEquals(readFontSize("18", false), 18);
  assertEquals(readFontSize(" 36 ", false), 36);
  assertEquals(readFontSize("10.55", false), 10.6);
  assertEquals(readFontSize("4", false), 8, "below 8 is held at 8");
  assertEquals(readFontSize("1000", false), 288, "above 288 is held at 288");
  assertEquals(readFontSize("Auto", true), "auto");
  assertEquals(readFontSize("AUTO", true), "auto");
  assertEquals(readFontSize("auto", false), null, "no Auto where the item takes none");
});

Deno.test("hostile: the box refuses anything that is no size", async () => {
  // Words, signs, units, other digits, markup, huge text, values that are no text, and names.
  const refused: unknown[] = [
    "abc",
    "",
    "  ",
    "NaN",
    "-1",
    "1e9",
    "12px",
    "0x10",
    "Infinity",
    "１８",
    "<script>",
    "18;",
    "x".repeat(1_000_000),
    "1".repeat(13),
    18,
    null,
    undefined,
    {},
    ...PROTOTYPE_WORDS,
  ];
  await expectPrototypeUntouched(() => {
    for (const text of refused) assertEquals(readFontSize(text, true), null, String(text));
  });
});

Deno.test("font size: the keys step every selected block that takes a size, as one change", () => {
  const blocks = [
    block({ id: "a", style: { fontSize: 18 } }),
    block({ id: "b", style: { fontSize: 18 } }),
    block({ id: "frame", kind: "frame" }),
    block({ id: "locked", locked: true, style: { fontSize: 18 } }),
  ];
  assertEquals(fontSizeStepCall(blocks, "up"), {
    command: "board.block.style",
    input: { ids: ["a", "b"], patch: { fontSize: 24 } },
  });
  assertEquals(fontSizeStepCall(blocks, "down")?.input["patch"], { fontSize: 14 });
  // A mixed selection, and Auto, step from 14.
  const mixed = [block({ id: "a", style: { fontSize: 18 } }), block({ id: "b" })];
  assertEquals(fontSizeStepCall(mixed, "up")?.input["patch"], { fontSize: 18 });
  // Nothing past either end, and nothing for a selection with no size.
  assertEquals(fontSizeStepCall([block({ id: "a", style: { fontSize: 288 } })], "up"), null);
  assertEquals(fontSizeStepCall([block({ id: "a", style: { fontSize: 10 } })], "down"), null);
  assertEquals(fontSizeStepCall([block({ id: "f", kind: "frame" })], "up"), null);
  assertEquals(fontSizeStepCall([], "up"), null);
});

Deno.test("font size: stepping the selection runs one call, and nothing for no block", async () => {
  const runs: unknown[] = [];
  const blocks = new Map([["a", block({ id: "a", style: { fontSize: 18 } })]]);
  const ports = {
    selection: () => ["a", "gone"],
    block: (id: string) => blocks.get(id),
    run: (calls: readonly unknown[]) => {
      runs.push(...calls);
      return Promise.resolve(true);
    },
  };
  await stepSelectionFontSize(ports, "up");
  await stepSelectionFontSize({ ...ports, selection: () => [] }, "up");
  assertEquals(runs.length, 1);
});

Deno.test("font size: a size a sticky's text would overflow is outgrown, and named", () => {
  const short = block({ id: "short", text: "Go" });
  const long = block({ id: "long", text: "A sticky with a good many words that fill it up" });
  const note = block({ id: "note", kind: "note", text: "Notes grow with their text" });
  const all = [short, long, note];
  assertEquals(outgrownBy(all, 10), []);
  assertEquals(outgrownBy(all, 288).map((each) => each.id), ["short", "long"]);
  assertEquals(outgrownBy(all, 48).map((each) => each.id), ["long"], "only the long one at 48");
  assertEquals(outgrownReason(all, 10), null);
  assertEquals(outgrownReason(all, 288), "Too big for “Go” and “A sticky with a good ma…”");
  const many = Array.from({ length: 5 }, (_, at) => block({ id: `s${at}`, text: `Item ${at}` }));
  assertEquals(outgrownReason(many, 288), "Too big for “Item 0” and “Item 1” and 3 more");
  assertEquals(blockWords(block({ id: "e" })), "an empty sticky");
  // Text is only ever text, a script among it.
  assertEquals(blockWords(block({ id: "x", text: "<b>hi</b>\n\nthere" })), "“<b>hi</b> there”");
});

Deno.test("font size: a sticky's fixed size scales with its resize, Auto and shapes stay", () => {
  const sized = block({ id: "s", style: { fontSize: 24 } });
  assertEquals(scaledFixedSize(sized, 2), 48);
  assertEquals(scaledFixedSize(sized, 0.33), 8, "held at 8");
  assertEquals(scaledFixedSize(sized, 20), 288, "held at 288");
  assertEquals(scaledFixedSize(sized, 1.05), 25.2, "to a tenth");
  assertEquals(scaledFixedSize(block({ id: "auto" }), 2), undefined, "Auto stays Auto");
  const shape = block({ id: "shape", kind: "shape", style: { fontSize: 24 } });
  assertEquals(scaledFixedSize(shape, 2), undefined, "a shape's box does not keep its ratio");
  for (const factor of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(scaledFixedSize(sized, factor), undefined, `${factor}`);
  }
  // A corner drag doubling a sticky stores its size doubled in the same change.
  const calls = reshapeBlocks([{ id: "s", x: 0, y: 0, w: 440, h: 400 }], [sized]);
  assertEquals(calls.map((call) => call.command), ["board.block.style", "board.block.resize"]);
  assertEquals(calls[0]?.input, { ids: ["s"], patch: { fontSize: 48 } });
  // Resizing it again scales from the size it now has.
  const again = reshapeBlocks([{ id: "s", x: 0, y: 0, w: 220, h: 200 }], [
    { ...sized, w: 440, h: 400, style: { fontSize: 48 } },
  ]);
  assertEquals(again[0]?.input, { ids: ["s"], patch: { fontSize: 24 } });
  // A move alone scales nothing.
  const moved = reshapeBlocks([{ id: "s", x: 10, y: 10, w: 220, h: 200 }], [sized]);
  assert(moved.every((call) => call.command !== "board.block.style"));
});

Deno.test("font size: Ctrl+Shift+. and Ctrl+Shift+, step the size, by the key's place", () => {
  // US: Shift with the full stop types ">", with the comma "<"; the chord is read by the key.
  const chords = pressChords(keyPress(">", { code: "Period", ctrlKey: true, shiftKey: true }));
  assert(chords.includes("Ctrl+Shift+."), chords.join(" "));
  const board = keyBoard({ selection: ["n1"] });
  board.press(">", { code: "Period", ctrlKey: true, shiftKey: true });
  board.press("<", { code: "Comma", ctrlKey: true, shiftKey: true });
  // German: Shift with the full stop types ":"; the key's place still steps the size.
  board.press(":", { code: "Period", ctrlKey: true, shiftKey: true });
  assertEquals(board.log, ["font size up", "font size down", "font size up"]);
  // Nothing selected, nothing stepped.
  const empty = keyBoard({ selection: [] });
  empty.press(">", { code: "Period", ctrlKey: true, shiftKey: true });
  assertEquals(empty.log.filter((entry) => entry.startsWith("font size")), []);
});

Deno.test("font size: the folded list dims the sizes the stickies outgrow, with the bar's reasons (#3417)", () => {
  const long = block({ id: "long", text: "A sticky with a good many words in it for sure" });
  const rows = [
    { id: "fontSize.auto", label: "Auto", does: { items: [] } },
    ...[10, 48, 288].map((size) => ({
      id: `fontSize.${size}`,
      label: `${size}`,
      does: { items: [] },
    })),
  ];
  const dimmed = dimOutgrownSizes(rows, [block({ id: "short", text: "Go" }), long]);
  assertEquals(dimmed.map((row) => row.disabled === undefined), [true, true, false, false]);
  assertEquals(
    dimmed[3]?.disabled,
    outgrownReason([block({ id: "short", text: "Go" }), long], 288),
  );
  assertEquals(dimmed[3]?.id, "fontSize.288", "the row keeps its id and what it does");
  assertEquals(dimOutgrownSizes(rows, []).every((row) => row.disabled === undefined), true);
});

Deno.test("hostile: the folded list passes rows named like prototypes and non-sizes through", async () => {
  const rows = PROTOTYPE_WORDS.flatMap((word) => [
    { id: `fontSize.${word}`, label: word, does: { items: [] } },
    { id: word, label: word, does: { items: [] } },
  ]);
  await expectPrototypeUntouched(() => {
    const out = dimOutgrownSizes(rows, [block({ id: "a", text: "x".repeat(5000) })]);
    assertEquals(out, rows);
    assertEquals(
      dimOutgrownSizes([{ id: "fontSize.", label: "", does: { items: [] } }], []).length,
      1,
    );
  });
});

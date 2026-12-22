/**
 * @module
 * The toolbar's Switch type menu (#173, ADR-0225): it names the kind every selected block is, or
 * Mixed; lists a sticky, a text block and a note; each choice runs `board.block.convert` for the
 * selected blocks that are not locked in place, in runs of at most 1,000 that are still one
 * change; it dims when every block is locked; sticky, text and note offer it and a frame does
 * not. Hostile: blocks named like inherited properties and 2,500 selected blocks.
 */
import { STICKY_VIEW } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { MAX_CONVERTED_BLOCKS } from "@notorious/commands";
import {
  SWITCH_TYPE_CHOICES,
  SWITCH_TYPE_SECTION,
  switchTypeState,
} from "../src/blocks/shared/switchType.ts";
import { NOTE_VIEW } from "../src/blocks/note/view.ts";
import { TEXT_VIEW } from "../src/blocks/text/view.ts";

/**
 * A block `id` of `kind`, locked in place when `locked`.
 */
function block(id: string, kind: string, locked = false): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked,
    lockedBy: locked ? { kind: "person", name: "Ana" } : null,
    style: NO_STYLE,
  };
}

/**
 * The choice of the menu with id `id`.
 */
function choice(id: string) {
  const found = SWITCH_TYPE_CHOICES.find((each) => each.id === id);
  assert(found !== undefined, id);
  return found;
}

Deno.test("switch type: the menu lists a sticky, a text block and a note by their rail words", () => {
  assertEquals(SWITCH_TYPE_CHOICES.map((each) => [each.id, each.label, each.icon]), [
    ["sticky", "Sticky", "sticky-note"],
    ["textBlock", "Text", "type"],
    ["note", "Note", "notepad-text"],
  ]);
  for (const each of SWITCH_TYPE_CHOICES) assertEquals(each.command, "board.block.convert");
});

Deno.test("switch type: the cell names the kind every block is, Mixed when they differ, nothing for none", () => {
  assertEquals(switchTypeState({ blocks: [] }), undefined);
  assertEquals(switchTypeState({ blocks: [block("a", "sticky"), block("b", "sticky")] }), "sticky");
  assertEquals(switchTypeState({ blocks: [block("a", "note")] }), "note");
  assertEquals(switchTypeState({ blocks: [block("a", "sticky"), block("b", "note")] }), "mixed");
});

Deno.test("switch type: a choice converts the blocks not locked in place, as one input", () => {
  const selection = {
    blocks: [block("a", "sticky"), block("b", "note", true), block("c", "textBlock")],
  };
  assertEquals(choice("note").inputs(selection), [{ ids: ["a", "c"], kind: "note" }]);
  assertEquals(choice("textBlock").enabled?.(selection), true);
});

Deno.test("switch type: when every block is locked the choices are dimmed and run nothing", () => {
  const selection = { blocks: [block("a", "sticky", true)] };
  for (const each of SWITCH_TYPE_CHOICES) {
    assertEquals(each.inputs(selection), []);
    assertEquals(each.enabled?.(selection), { reason: "Locked in place" });
  }
});

Deno.test("switch type: 2,500 blocks go in runs of at most the command's limit", () => {
  const blocks = Array.from({ length: 2_500 }, (_, index) => block(`b${index}`, "sticky"));
  const runs = choice("note").inputs({ blocks });
  assertEquals(runs.length, 3);
  const sizes = runs.map((run) => {
    const ids: unknown = Reflect.get(Object(run), "ids");
    return Array.isArray(ids) ? ids.length : -1;
  });
  assertEquals(sizes, [MAX_CONVERTED_BLOCKS, MAX_CONVERTED_BLOCKS, 500]);
});

Deno.test("switch type: ids named like inherited properties pass through as text", async () => {
  await expectPrototypeUntouched(() => {
    const blocks = PROTOTYPE_WORDS.map((word) => block(word, "sticky"));
    const [run] = choice("note").inputs({ blocks });
    assertEquals(run, { ids: [...PROTOTYPE_WORDS], kind: "note" });
    assertEquals(switchTypeState({ blocks }), "sticky");
  });
});

Deno.test("switch type: a sticky, a text block and a note offer it", () => {
  // A frame offers none; the frame's view is the frames plugin's and is tested there.
  for (const view of [STICKY_VIEW, TEXT_VIEW, NOTE_VIEW]) {
    assert(view.toolbar.includes(SWITCH_TYPE_SECTION), view.kind);
  }
});

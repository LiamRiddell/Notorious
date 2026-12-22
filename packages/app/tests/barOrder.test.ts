/**
 * @module
 * Every kind's context toolbar follows the one order (parity/rail/sticky.md, ADR-0461 addendum):
 * each section of every kind sits at an order `SECTION_ORDER` names and in a group
 * `SECTION_GROUP` names (or on its own), so no kind places a section ad hoc; sections two kinds
 * share by id agree; the order's slots run in the reference whiteboard's sequence; and the sticky's
 * bar reads as the reference whiteboard's sticky bar does.
 */
import "#every-plugin-model";
import "#every-plugin-page";
import { assert, assertEquals } from "@std/assert";
import { viewsInOrder } from "../src/blocks/registry.ts";
import { SECTION_GROUP, SECTION_ORDER } from "../src/blocks/shared/sections.ts";
import type { ToolbarSection } from "../src/blocks/shared/contract.ts";

/**
 * The slots in the reference whiteboard's sequence, left to right: a bar reads type, text, look,
 * what it says, comment, lock, ask.
 */
const REFERENCE_SEQUENCE = [
  "switchType",
  "font",
  "fontSize",
  "marks",
  "align",
  "textLink",
  "linkTo",
  "textColor",
  "border",
  "fill",
  "author",
  "tags",
  "react",
  "layout",
  "group",
  "comment",
  "lock",
  "ask",
] as const;

/**
 * Every section of every kind, with the kind that declares it.
 */
function everySection(): { readonly kind: string; readonly section: ToolbarSection }[] {
  return viewsInOrder().flatMap((view) =>
    view.toolbar.map((section) => ({ kind: view.kind, section }))
  );
}

Deno.test("bar order: every kind's sections sit at an order and in a group the one order names", () => {
  const orders = new Set<number>(Object.values(SECTION_ORDER));
  const groups = new Set<string>(Object.values(SECTION_GROUP));
  const sections = everySection();
  assert(sections.length > 100, `${sections.length} sections read`);
  for (const { kind, section } of sections) {
    assert(orders.has(section.order), `${kind}: ${section.id} sits at ${section.order}`);
    const group = section.group;
    assert(group === undefined || groups.has(group), `${kind}: ${section.id} in group ${group}`);
  }
});

Deno.test("bar order: a section two kinds share by id sits the same in both", () => {
  const seen = new Map<string, string>();
  for (const { kind, section } of everySection()) {
    const place = `${section.order}|${section.group ?? "-"}|${section.priority}`;
    const known = seen.get(section.id);
    if (known !== undefined) assertEquals(place, known, `${kind}: ${section.id}`);
    else seen.set(section.id, place);
  }
});

Deno.test("bar order: the slots run in the reference whiteboard's sequence", () => {
  const values = REFERENCE_SEQUENCE.map((name) => SECTION_ORDER[name]);
  for (let index = 1; index < values.length; index++) {
    const before = values[index - 1] ?? 0;
    const after = values[index] ?? 0;
    assert(
      before < after,
      `${REFERENCE_SEQUENCE[index - 1]} (${before}) before ${REFERENCE_SEQUENCE[index]} (${after})`,
    );
  }
  // Bold, Align, lists and Link to are one group, and Show author, Add tag and the reaction are one.
  assertEquals(SECTION_GROUP.marks, SECTION_GROUP.text);
  assertEquals(SECTION_GROUP.content, "content");
});

Deno.test("bar order: the sticky's bar reads as the reference whiteboard's sticky bar does", () => {
  const sticky = viewsInOrder().find((view) => view.kind === "sticky");
  assert(sticky !== undefined);
  // The block sections as the bar draws them: by order, then id, with Unlock (shown only when
  // locked) left out.
  const ids = sticky.toolbar
    .filter((section) => section.mode === "block" && section.id !== "unlock")
    .sort((one, other) => one.order - other.order || (one.id < other.id ? -1 : 1))
    .map((section) => section.id);
  assertEquals(ids, [
    "switch-type",
    "sticky.fontStyle",
    "style.size.auto.fontSize",
    "text.marks",
    "text.italic",
    "text.underline",
    "text.strike",
    "style.align.textAlign.verticalAlign",
    "link-to",
    "sticky.size",
    "style.fill.sticky.custom",
    "sticky.author",
    "sticky.tags",
    "layout.align",
    "group",
    "lock",
  ]);
});

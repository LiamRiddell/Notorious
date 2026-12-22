/**
 * @module
 * Every alpha kind's context toolbar holds to its width cap (#1794): the reference whiteboard's bar for the kind plus at
 * most 10%, the sticky's 672. On the composed page each kind with a cap composes its bar for one
 * block; what fits stays on the bar in the one slot order (rule B1), and everything else folds into
 * More, so no control is lost and each is still a command. Hidden alpha features add nothing.
 */
import "#plugin-words";
import "../modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  barWidth,
  composeToolbar,
  fitSections,
  shownSections,
  toolbarWidthCap,
  viewsInOrder,
} from "@notorious/app";
import { composePage } from "@notorious/app/page";
import { PAGE_PLUGIN_PACKAGES } from "../page.ts";

composePage(PAGE_PLUGIN_PACKAGES);

/**
 * The caps the alpha kinds' views declare, from the reference whiteboard's bars (fiveStars parity).
 */
const EXPECTED_CAPS: Readonly<Record<string, number>> = Object.freeze({
  sticky: 672,
  shape: 996,
  image: 904,
  textBlock: 851,
  linkCard: 511,
  frame: 440,
  stroke: 260,
});

/**
 * One plain block of `kind`, as the scene hands the bar one.
 */
function blockOf(kind: string): SceneBlock {
  return {
    id: `one-${kind}`,
    kind,
    x: 0,
    y: 0,
    w: 240,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
  };
}

/**
 * The bar for one block of `kind`: its sections composed, and those that fit its cap.
 */
function barFor(kind: string) {
  const view = viewsInOrder().find((each) => each.kind === kind);
  assert(view !== undefined, `the page has the ${kind} kind`);
  const offer = {
    kind,
    // Only what a held plugin or feature leaves shown, as the kind's instance hands it the bar.
    sections: shownSections(view.toolbar),
    blocks: [blockOf(kind)],
    ...(view.toolbarWidth === undefined ? {} : { widthCap: view.toolbarWidth }),
  };
  const sections = composeToolbar([offer], {
    editing: false,
    covers: true,
    lockedBy: () => undefined,
  });
  const cap = toolbarWidthCap([offer]);
  return { cap, sections, ...fitSections(sections, cap) };
}

Deno.test("toolbar width caps: each alpha kind declares the reference whiteboard's width plus at most 10%", () => {
  for (const [kind, cap] of Object.entries(EXPECTED_CAPS)) {
    const view = viewsInOrder().find((each) => each.kind === kind);
    assertEquals(view?.toolbarWidth, cap, kind);
  }
});

Deno.test("toolbar width caps: each bar fits its cap, the rest in More, nothing lost", () => {
  for (const [kind, expected] of Object.entries(EXPECTED_CAPS)) {
    const { cap, sections, shown, folded } = barFor(kind);
    assertEquals(cap, expected, kind);
    assert(barWidth(shown) <= cap, `${kind}: ${barWidth(shown)} wide over ${cap}`);
    // Every section is on the bar or in More: none dropped, none twice.
    assertEquals(shown.length + folded.length, sections.length, kind);
    assertEquals(new Set([...shown, ...folded]).size, sections.length, kind);
  }
});

Deno.test("toolbar width caps: what stays on the bar keeps the one section order", () => {
  for (const kind of Object.keys(EXPECTED_CAPS)) {
    const { shown } = barFor(kind);
    // The bar's one order is `SECTION_ORDER` (ADR-0500): what is shown stands in it.
    const orders = shown.map((section) => section.order);
    assertEquals(orders, [...orders].sort((one, other) => one - other), kind);
  }
});

Deno.test("toolbar width caps: held plugins put no control on any bar", () => {
  // Voting, stamps and layers are held plugins; tags and reactions wait for the cut-back lane's hold.
  for (const kind of Object.keys(EXPECTED_CAPS)) {
    const { sections } = barFor(kind);
    const ids = sections.flatMap((section) => section.controls.map((each) => each.control.id));
    for (const held of ["vote", "stamp", "layer"]) {
      assert(!ids.some((id) => id.toLowerCase().includes(held)), `${kind} offers ${held}`);
    }
  }
});

Deno.test("toolbar width caps: hostile caps leave a bar held only by its room", () => {
  const offer = { kind: "sticky", sections: [], blocks: [] };
  for (const widthCap of [Number.NaN, 0, -672, Number.NEGATIVE_INFINITY]) {
    assertEquals(toolbarWidthCap([{ ...offer, widthCap }]), Number.POSITIVE_INFINITY);
  }
  assertEquals(toolbarWidthCap([]), Number.POSITIVE_INFINITY);
  // Several kinds share no one cap.
  assertEquals(
    toolbarWidthCap([{ ...offer, widthCap: 672 }, { ...offer, kind: "shape", widthCap: 996 }]),
    Number.POSITIVE_INFINITY,
  );
});

Deno.test("toolbar width caps: a drawing's bar is the reference whiteboard's ink and Lock, the rest in More (#1794)", () => {
  const { shown, folded } = barFor("stroke");
  const onBar = shown.flatMap((section) => section.controls.map((each) => each.control.id));
  assert(onBar.includes("style") && onBar.includes("lock"), onBar.join(" "));
  // Tool and Opacity are folded into More, each still a command (#1899). Comment follows them
  // once the thickness slider takes its room on the bar (ADR-0481).
  for (const control of ["tool", "opacity"]) {
    assert(!onBar.includes(control), `${control} folds into More`);
    assert(
      folded.some((section) => section.controls.some((each) => each.control.id === control)),
      `${control} is in More`,
    );
  }
  // The reference whiteboard's drawing bar is 245 wide: ours holds within a tenth of it and a
  // little more.
  assert(barWidth(shown) <= 260, `${barWidth(shown)} wide`);
});

Deno.test("toolbar width caps: a shape's text edit keeps one Text color and one Highlight (parity pass 8)", () => {
  const view = viewsInOrder().find((each) => each.kind === "shape");
  assert(view !== undefined);
  const offer = {
    kind: "shape",
    sections: shownSections(view.toolbar),
    blocks: [blockOf("shape")],
    widthCap: view.toolbarWidth ?? Number.POSITIVE_INFINITY,
  };
  const at = (editing: boolean) =>
    composeToolbar([offer], { editing, covers: true, lockedBy: () => undefined })
      .map((section) => section.id);
  const editing = at(true);
  // The edit's own Text color and Highlight stand in for the whole text's.
  assert(editing.includes("edit.textColor") && editing.includes("edit.highlight"), editing.join());
  assertEquals(editing.filter((id) => id.startsWith("style.textColor.")), [], editing.join());
  assertEquals(editing.filter((id) => id === "text.highlight"), [], editing.join());
  // With no edit, the whole text's are on the bar and the edit's are not.
  const block = at(false);
  assert(block.some((id) => id.startsWith("style.textColor.")), block.join());
  assertEquals(block.filter((id) => id.startsWith("edit.")), [], block.join());
  // Editing, the bar is no wider than its cap once fitted.
  const sections = composeToolbar([offer], {
    editing: true,
    covers: true,
    lockedBy: () => undefined,
  });
  const { shown } = fitSections(sections, toolbarWidthCap([offer]));
  assert(barWidth(shown) <= offer.widthCap, `${barWidth(shown)} over ${offer.widthCap}`);
});

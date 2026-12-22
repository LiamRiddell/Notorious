/**
 * @module
 * The chevron on a folded table's own header row (#777, ADR-0159, #1507; a note's is the header
 * pill's, ADR-0456): its target is the kit's 32 header row from 4
 * to 36 across and 12 to 44 down, it is taken only while the kit shows it (the note collapsed or
 * selected), and a card too small to hold it, or with a size that is not a size, has none. The
 * press itself is tested in sceneInput.test.ts.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import {
  COLLAPSE_TOGGLE_TARGET,
  collapseToggleRect,
  collapseToggleShown,
  pressedToggle,
  pressesCollapseToggle,
  type ToggleCard,
} from "../src/collapseToggle.ts";
import { FALLBACK_DRAWING } from "../src/blocks/drawing.ts";
import { BLOCK_DRAWINGS } from "../src/blocks/registry.ts";

const RECT = { x: 100, y: 200, w: 320, h: 56 };
const FOLDED: ToggleCard = { rect: RECT, collapsed: true, selected: false };

Deno.test("collapse toggle: the target is the kit's header row, 4 to 36 across, 12 to 44 down", () => {
  assertEquals(COLLAPSE_TOGGLE_TARGET, { x: 4, y: 12, w: 32, h: 32 });
  assertEquals(collapseToggleRect(RECT), { x: 104, y: 212, w: 32, h: 32 });
  assertEquals(collapseToggleRect({ ...RECT, x: -50, y: -10 }), { x: -46, y: 2, w: 32, h: 32 });
});

Deno.test("collapse toggle: shown while collapsed or selected, never on an open card at rest", () => {
  assertEquals(collapseToggleShown({ collapsed: true, selected: false }), true);
  assertEquals(collapseToggleShown({ collapsed: false, selected: true }), true);
  assertEquals(collapseToggleShown({ collapsed: true, selected: true }), true);
  assertEquals(collapseToggleShown({ collapsed: false, selected: false }), false);
});

Deno.test("collapse toggle: a press on the target, its edges included, and nowhere else", () => {
  for (const point of [{ x: 120, y: 228 }, { x: 104, y: 212 }, { x: 136, y: 244 }]) {
    assert(pressesCollapseToggle(FOLDED, point), JSON.stringify(point));
  }
  for (
    const point of [{ x: 103.9, y: 228 }, { x: 137, y: 228 }, { x: 120, y: 211 }, {
      x: 120,
      y: 245,
    }, { x: 300, y: 228 }]
  ) {
    assertEquals(pressesCollapseToggle(FOLDED, point), false, JSON.stringify(point));
  }
  // An open card the person has not selected shows no chevron to press.
  assertEquals(pressesCollapseToggle({ ...FOLDED, collapsed: false }, { x: 120, y: 228 }), false);
  assert(
    pressesCollapseToggle({ ...FOLDED, collapsed: false, selected: true }, { x: 120, y: 228 }),
  );
});

Deno.test("collapse toggle: a card too small to hold it has none", () => {
  assertEquals(collapseToggleRect({ ...RECT, w: 35 }), null);
  assertEquals(collapseToggleRect({ ...RECT, h: 43 }), null);
  assertEquals(collapseToggleRect({ ...RECT, w: 36, h: 44 }), { x: 104, y: 212, w: 32, h: 32 });
  // A collapsed sticky shorter than the header keeps its own height and holds no chevron.
  assertEquals(
    pressesCollapseToggle({ ...FOLDED, rect: { ...RECT, h: 30 } }, { x: 120, y: 220 }),
    false,
  );
});

Deno.test("collapse toggle: sizes and points that are not numbers press nothing", () => {
  for (const edge of [...NUMERIC_EDGES, Number.NaN, Number.POSITIVE_INFINITY]) {
    for (
      const rect of [{ ...RECT, x: edge }, { ...RECT, y: edge }, { ...RECT, w: edge }, {
        ...RECT,
        h: edge,
      }]
    ) {
      const target = collapseToggleRect(rect);
      if (target !== null) assert(Object.values(target).every(Number.isFinite), String(edge));
    }
    assertEquals(pressesCollapseToggle(FOLDED, { x: edge, y: 228 }), edge >= 104 && edge <= 136);
    assertEquals(pressesCollapseToggle(FOLDED, { x: 120, y: Number.NaN }), false);
  }
});

// The table's chevron is the tables plugin's drawing's (its tableDrawing.test.ts).
Deno.test("collapse toggle: no shared drawing has a chevron, the note's is the header pill's (ADR-0456)", () => {
  const kinds = Object.entries(BLOCK_DRAWINGS).filter(([, drawing]) =>
    drawing.collapseToggle !== undefined
  );
  assertEquals(kinds.map(([kind]) => kind), []);
  assertEquals(FALLBACK_DRAWING.collapseToggle, undefined);
});

Deno.test("collapse toggle: a press needs a chevron, the card's clip and the target (hostile)", () => {
  const card = {
    rect: { x: 100, y: 200, w: 320, h: 56 },
    selected: false,
    block: { collapsed: true },
  };
  const on = { x: 120, y: 228 };
  assertEquals(pressedToggle("t", card, on, "folded", undefined), { id: "t", collapsed: true });
  assertEquals(pressedToggle("t", card, on, undefined, undefined), undefined);
  assertEquals(pressedToggle("t", card, on, false, undefined), undefined);
  // A frame's clip that leaves the point out, and a point off the target.
  const clip = { x: 0, y: 0, w: 50, h: 50 };
  assertEquals(pressedToggle("t", { ...card, clip }, on, "folded", undefined), undefined);
  assertEquals(pressedToggle("t", card, { x: 300, y: 228 }, "folded", undefined), undefined);
  // An open table takes no press while only a folded chevron shows; a selected note's shows.
  const open = { ...card, block: { collapsed: false } };
  assertEquals(pressedToggle("t", open, on, "folded", undefined), undefined);
  assertEquals(pressedToggle("t", { ...open, selected: true }, on, true, undefined), {
    id: "t",
    collapsed: false,
  });
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(pressedToggle(word, card, on, "folded", 0)?.id, word);
  }
});

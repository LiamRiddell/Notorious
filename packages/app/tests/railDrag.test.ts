/**
 * @module
 * Dragging a block kind from the tool rail onto the board (#534, ADR-0214): a slot that adds
 * blocks drags its kind and the choice it keeps, Select and the line tool drag nothing; a press
 * becomes a drag past six pixels; a drop over the board runs one `app.board.add` at the board
 * point, and a drop over chrome, off the board or at a point that is no number adds nothing.
 */
import "#sticky-page";
import "./frameStandIns.ts";
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, PROTOTYPE_WORDS } from "#test-kit";
import { boardDropPoint, DRAG_THRESHOLD, dropCalls, slotKind, traveled } from "../src/railDrag.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";

/**
 * The slot whose tools hold `tool`.
 */
function slotOf(tool: string) {
  return RAIL_SLOTS.find((slot) => slot.tools.some((each) => each === tool));
}

Deno.test("rail drag: a slot drags the kind it adds; Select and the line tool drag none", () => {
  assertEquals(slotKind(slotOf("sticky")), "sticky");
  assertEquals(slotKind(slotOf("frame")), "frame");
  assertEquals(slotKind(slotOf("textBlock")), "textBlock");
  assertEquals(slotKind(slotOf("select")), null);
  assertEquals(slotKind(slotOf("connect")), null);
  assertEquals(slotKind(undefined), null);
});

Deno.test("rail drag: a press becomes a drag past the threshold, in any direction", () => {
  const from = { x: 10, y: 10 };
  assert(!traveled(from, { x: 10 + DRAG_THRESHOLD - 1, y: 10 }));
  assert(traveled(from, { x: 10 + DRAG_THRESHOLD, y: 10 }));
  assert(traveled(from, { x: 10, y: 10 - DRAG_THRESHOLD }));
  assert(!traveled(from, { x: 13, y: 13 }));
});

Deno.test("rail drag: a drop adds the kind at the board point, in the choice dragged", () => {
  const sticky = { slot: "sticky", kind: "sticky" as const, variant: "pink-m" };
  assertEquals(dropCalls(sticky, { x: 120, y: -40 }), [{
    command: "app.board.add",
    input: { kind: "sticky", at: { x: 120, y: -40 }, variant: "pink-m" },
  }]);
  assertEquals(dropCalls({ ...sticky, variant: null }, { x: 1, y: 2 }), [{
    command: "app.board.add",
    input: { kind: "sticky", at: { x: 1, y: 2 } },
  }]);
  // Off the board, or at a point that is no number, nothing is added.
  assertEquals(dropCalls(sticky, null), []);
  for (const value of NUMERIC_EDGES) {
    if (Number.isFinite(value)) continue;
    assertEquals(dropCalls(sticky, { x: value, y: 0 }), []);
  }
});

/**
 * A fake element: inside the board or not, under chrome or not.
 */
function element(inside: boolean, chrome: boolean) {
  return {
    inside,
    closest: (selector: string) => (chrome && selector.includes("data-region") ? {} : null),
  };
}

/**
 * What a fake element is.
 */
type Fake = ReturnType<typeof element>;

Deno.test("rail drag: a drop lands on the board, never on chrome or off the board", () => {
  // A board twice the page's scale, and a drop at (50, 60) over whatever `under` is.
  const surface = { contains: (other: { inside: boolean }) => other.inside };
  const at = (under: ReturnType<typeof element> | null) =>
    boardDropPoint<Fake>(
      { elementFromPoint: () => under },
      surface,
      { x: 50, y: 60 },
      (client) => ({
        x: client.x * 2,
        y: client.y * 2,
      }),
    );
  assertEquals(at(element(true, false)), { x: 100, y: 120 });
  assertEquals(at(element(true, true)), null, "over the rail or the toolbar");
  assertEquals(at(element(false, false)), null, "off the board");
  assertEquals(at(null), null, "outside the window");
  assertEquals(
    boardDropPoint<Fake>(
      { elementFromPoint: () => element(true, false) },
      null,
      { x: 1, y: 1 },
      () => ({ x: 0, y: 0 }),
    ),
    null,
    "no board drawn",
  );
  assertEquals(
    boardDropPoint<Fake>({ elementFromPoint: () => element(true, false) }, surface, {
      x: Number.NaN,
      y: 1,
    }, () => ({ x: 0, y: 0 })),
    null,
  );
});

Deno.test("hostile: a variant named like a prototype word travels as plain text", () => {
  for (const word of PROTOTYPE_WORDS) {
    const calls = dropCalls({ slot: "sticky", kind: "sticky", variant: word }, { x: 0, y: 0 });
    assertEquals(calls[0]?.input, { kind: "sticky", at: { x: 0, y: 0 }, variant: word });
  }
});

Deno.test("rail drag: a template card's drop runs app.template.place with the board point as its top start (#3431)", () => {
  const source = { slot: "template", kind: null, variant: null, template: "retro" } as const;
  assertEquals(dropCalls(source, { x: 120, y: -40 }), [{
    command: "app.template.place",
    input: { template: "retro", at: { x: 120, y: -40 } },
  }]);
  // Over chrome, off the board or at a point that is no number, nothing is placed.
  assertEquals(dropCalls(source, null), []);
  for (const edge of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))) {
    assertEquals(dropCalls(source, { x: edge, y: 0 }), []);
    assertEquals(dropCalls(source, { x: 0, y: edge }), []);
  }
});

Deno.test("hostile: a template named like a prototype word or script travels as plain text (#3431)", () => {
  for (const word of [...PROTOTYPE_WORDS, "<script>alert(1)</script>", "../../x", "a\u202eb"]) {
    const calls = dropCalls({ slot: "template", kind: null, variant: null, template: word }, {
      x: 1,
      y: 2,
    });
    assertEquals(calls[0]?.input, { template: word, at: { x: 1, y: 2 } });
  }
});

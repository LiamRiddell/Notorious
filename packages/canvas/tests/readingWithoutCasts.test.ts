/**
 * @module
 * The canvas reads what it is handed by checking it, never by claiming its shape: frames of
 * cards of different lengths or with holes, colors from the page's tokens, rectangles and
 * points from anywhere, the page's key events, and the index's hit test after a removal. Each
 * answers honestly for hostile input and never throws or touches `Object.prototype`.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import {
  boundsOf,
  cssColorToNumber,
  type DrawnCard,
  FALLBACK_THEME,
  handleAt,
  readSceneTheme,
  sameCards,
  sameContent,
  SpatialIndex,
} from "../module.ts";
import { isKeyEvent } from "../src/sceneListeners.ts";
import { NO_STYLE } from "@notorious/model/blocks";

const block = {
  id: "n1",
  kind: "note" as const,
  x: 0,
  y: 0,
  w: 320,
  h: 200,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  style: NO_STYLE,
  z: "",
  locked: false,
  lockedBy: null,
};

const RESULTS: DrawnCard["results"] = [];

/**
 * A card drawn at `x`, sharing its block and results with every other, as one board's frames do.
 */
const card = (x = 0): DrawnCard => ({
  block,
  rect: { x, y: 0, w: 320, h: 200 },
  results: RESULTS,
  selected: false,
});

Deno.test("frames: cards compare one for one, and a hole in the second frame is a change", () => {
  const frame = [card(0), card(10)];
  assert(sameCards(frame, [card(0), card(10)]));
  assert(sameContent(frame, [card(5), card(15)]), "only places moved");
  assert(!sameCards(frame, [card(0)]));
  assert(!sameCards([], [card(0)]));
  assert(sameCards([], []));
  // A frame with a hole has the same length but no card there: a change, never a throw.
  const holed: DrawnCard[] = [card(0)];
  holed.length = 2;
  assert(!sameCards(frame, holed));
  assert(!sameContent(frame, holed));
});

Deno.test("colors: every CSS form reads, and anything else falls back", () => {
  assertEquals(cssColorToNumber("#abc"), 0xaabbcc);
  assertEquals(cssColorToNumber(" #2563EB "), 0x2563eb);
  assertEquals(cssColorToNumber("#2563eb80"), 0x2563eb, "the alpha is dropped");
  assertEquals(cssColorToNumber("rgb(37, 99, 235)"), 0x2563eb);
  assertEquals(cssColorToNumber("rgba(300 0 0 / 50%)"), 0xff0000, "a channel past 255 is 255");
  assertEquals(cssColorToNumber("rgb(0,0,0)"), 0);
  for (
    const odd of [
      "",
      "#",
      "#ab",
      "#abcd1",
      "red",
      "rgb()",
      "rgb(1, 2)",
      "\uff03fff",
      "#\uff10\uff10\uff10",
    ]
  ) {
    assertEquals(cssColorToNumber(odd), undefined, odd);
  }
});

Deno.test("colors: hostile: tokens the page could hold read as a color or not at all", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of [...TEXT_EDGES, ...PROTOTYPE_WORDS, "#".padEnd(100_000, "f")]) {
      const read = cssColorToNumber(value);
      assert(read === undefined || (Number.isInteger(read) && read >= 0 && read <= 0xffffff));
    }
  });
  // Every peer token missing takes its own fallback, and every one present is read.
  assertEquals(readSceneTheme(() => "").peers, FALLBACK_THEME.peers);
  assertEquals(readSceneTheme(() => "#000").peers, FALLBACK_THEME.peers.map(() => 0));
});

Deno.test("rectangles: hostile: only finite numbers measure, read like a destructure", async () => {
  await expectPrototypeUntouched(() => {
    const good = { x: 0, y: 0, w: 10, h: 10 };
    // A rectangle whose fields are inherited or behind getters reads as it always has.
    const inherited = Object.create(good);
    const behindGetters = {
      get x() {
        return 0;
      },
      y: 0,
      w: 10,
      h: 10,
    };
    assertEquals(boundsOf([inherited, behindGetters]), good);
    // Values that are not finite numbers go around the types, as a stored board's could.
    for (const value of VALUE_EDGES) {
      const finite = typeof value === "number" && Number.isFinite(value);
      const bounds = Reflect.apply(boundsOf, undefined, [[{ ...good, x: value }]]);
      assertEquals(bounds, finite ? { ...good, x: value } : undefined, typeof value);
      const handle = Reflect.apply(handleAt, undefined, [good, { x: 0, y: value }, 1]);
      if (!finite) assertEquals(handle, undefined, typeof value);
    }
    for (const word of PROTOTYPE_WORDS) {
      const smuggled = JSON.parse(`{"${word}": {"x": 1}, "x": 0, "y": 0, "w": 10, "h": 10}`);
      assertEquals(boundsOf([smuggled]), good, word);
    }
    for (const notList of [null, undefined, 3, "rects", {}]) {
      assertEquals(Reflect.apply(boundsOf, undefined, [notList]), undefined, String(notList));
    }
  });
});

/**
 * A page event of `type` carrying `fields`, as a test or an older webview sends it.
 */
function pageEvent(type: string, fields: Record<string, unknown>): Event {
  return Object.assign(new Event(type), fields);
}

Deno.test("key events: only an event naming its key with every modifier reads as one", async () => {
  const modifiers = {
    shiftKey: false,
    altKey: false,
    ctrlKey: true,
    metaKey: false,
    repeat: false,
  };
  assert(isKeyEvent(pageEvent("keydown", { code: "Space", ...modifiers })));
  assert(isKeyEvent(pageEvent("keyup", { code: "", ...modifiers })));
  assert(!isKeyEvent(new Event("keydown")));
  assert(!isKeyEvent(pageEvent("keydown", { code: "Space" })), "no modifiers");
  assert(!isKeyEvent(pageEvent("keydown", { ...modifiers, code: 32 })));
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) {
      const read = isKeyEvent(
        pageEvent("keydown", { code: "KeyA", ...modifiers, shiftKey: value }),
      );
      assertEquals(read, typeof value === "boolean", typeof value);
    }
    for (const word of PROTOTYPE_WORDS) {
      assert(!isKeyEvent(pageEvent("keydown", { code: word, ...modifiers, repeat: word })), word);
    }
  });
});

Deno.test("index: a hit after a removal finds what is left, never the removed block", () => {
  const index = new SpatialIndex();
  index.set("under", { x: 0, y: 0, w: 100, h: 100 }, 1, { z: "a", parent: null });
  index.set("over", { x: 0, y: 0, w: 100, h: 100 }, 1, { z: "b", parent: null });
  assertEquals(index.hit({ x: 50, y: 50 }), "over");
  index.delete("over");
  assertEquals(index.hit({ x: 50, y: 50 }), "under");
  index.clear();
  assertEquals(index.hit({ x: 50, y: 50 }), undefined);
});

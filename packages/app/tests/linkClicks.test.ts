/**
 * Ctrl+click on a link in a card (#170, ADR-0121): which presses open a link, and which link is
 * drawn under a point, wrapped runs and cards over cards included.
 */
import { assertEquals } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import {
  type DrawnLink,
  LINK_ATTRIBUTE,
  linkAt,
  type LinkPress,
  opensLink,
  type PageRect,
} from "../src/linkClicks.ts";

/**
 * A press of the main button at the origin with no key held, `fields` changed.
 */
function press(fields: Partial<LinkPress> = {}): LinkPress {
  return {
    button: 0,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    clientX: 0,
    clientY: 0,
    ...fields,
  };
}

/**
 * A drawn link run with `url` (or no address) over `rects`.
 */
function drawn(url: string | null, ...rects: PageRect[]): DrawnLink {
  return {
    getAttribute: (name) => name === LINK_ATTRIBUTE ? url : null,
    getClientRects: () => rects,
  };
}

/**
 * A rectangle from its left, top, width and height.
 */
function rect(left: number, top: number, width: number, height: number): PageRect {
  return { left, top, right: left + width, bottom: top + height };
}

Deno.test("opensLink: Ctrl or Cmd with the main button, and nothing else", () => {
  assertEquals(opensLink(press({ ctrlKey: true })), true);
  assertEquals(opensLink(press({ metaKey: true })), true);
  assertEquals(opensLink(press()), false, "a plain click selects");
  assertEquals(opensLink(press({ ctrlKey: true, shiftKey: true })), false, "adds to selection");
  assertEquals(opensLink(press({ ctrlKey: true, altKey: true })), false);
  assertEquals(opensLink(press({ ctrlKey: true, button: 2 })), false, "the context menu");
  assertEquals(opensLink(press({ ctrlKey: true, button: 1 })), false, "the middle button pans");
});

Deno.test("opensLink: AltGr, which Windows sends as Ctrl, opens nothing", () => {
  const altGraph = press({ ctrlKey: true, getModifierState: (key) => key === "AltGraph" });
  assertEquals(opensLink(altGraph), false);
  const plain = press({ ctrlKey: true, getModifierState: () => false });
  assertEquals(opensLink(plain), true);
});

Deno.test("linkAt: the link under the point, edges included, or null", () => {
  const links = [drawn("https://a.example", rect(10, 10, 50, 20))];
  assertEquals(linkAt(links, 30, 20), "https://a.example");
  assertEquals(linkAt(links, 10, 10), "https://a.example", "the top left corner");
  assertEquals(linkAt(links, 60, 30), "https://a.example", "the bottom right corner");
  assertEquals(linkAt(links, 61, 20), null);
  assertEquals(linkAt(links, 30, 9.5), null);
  assertEquals(linkAt([], 30, 20), null);
});

Deno.test("linkAt: a link wrapped over two lines is found on either, not between them", () => {
  const wrapped = [drawn("https://b.example", rect(100, 0, 40, 20), rect(0, 20, 60, 20))];
  assertEquals(linkAt(wrapped, 120, 10), "https://b.example");
  assertEquals(linkAt(wrapped, 30, 30), "https://b.example");
  assertEquals(linkAt(wrapped, 80, 30), null, "after the second line's end");
});

Deno.test("linkAt: of cards drawn over each other, the one on top is found", () => {
  const under = drawn("https://under.example", rect(0, 0, 100, 100));
  const over = drawn("https://over.example", rect(50, 50, 100, 100));
  assertEquals(linkAt([under, over], 75, 75), "https://over.example");
  assertEquals(linkAt([under, over], 25, 25), "https://under.example");
});

Deno.test("linkAt: hostile: runs with no address, odd points and prototype-named addresses", () => {
  const empty = [drawn(null, rect(0, 0, 10, 10)), drawn("", rect(0, 0, 10, 10))];
  assertEquals(linkAt(empty, 5, 5), null);
  const links = [drawn("https://a.example", rect(0, 0, 10, 10))];
  for (const value of [NaN, Infinity, -Infinity]) {
    assertEquals(linkAt(links, value, 5), null);
    assertEquals(linkAt(links, 5, value), null);
  }
  // An address is handed on as text for the core to read; a prototype name is only text.
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(linkAt([drawn(word, rect(0, 0, 10, 10))], 5, 5), word);
  }
  // Many runs are read in one pass.
  const many = Array.from(
    { length: 10_000 },
    (_, index) => drawn(`https://${index}.x`, rect(index, 0, 1, 1)),
  );
  const started = performance.now();
  assertEquals(linkAt(many, 9_999.5, 0.5), "https://9999.x");
  assertFasterThan(performance.now() - started, 50, "the time limit");
});

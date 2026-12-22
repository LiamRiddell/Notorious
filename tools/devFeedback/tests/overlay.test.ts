import { assert, assertEquals } from "@std/assert";
import { PATH_ESCAPES, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { readConfig, readSignal } from "../overlay/client.ts";
import { shortText, wordsOf } from "../overlay/describe.ts";
import {
  type ElementLike,
  isStableId,
  positionAmongSameTag,
  selectorPath,
  type SelectorScope,
  stepOf,
} from "../overlay/selector.ts";
import { FEEDBACK_LIMITS } from "../schema.ts";

/**
 * A little tree of elements for the selector builder.
 */
function tree(): { root: ElementLike; items: ElementLike[]; scope: SelectorScope } {
  const make = (tagName: string, id = "", attributes: Record<string, string> = {}) => {
    const node: {
      tagName: string;
      id: string;
      parentElement: ElementLike | null;
      previousElementSibling: ElementLike | null;
      nextElementSibling: ElementLike | null;
      getAttribute(name: string): string | null;
    } = {
      tagName,
      id,
      parentElement: null,
      previousElementSibling: null,
      nextElementSibling: null,
      getAttribute: (name) => attributes[name] ?? null,
    };
    return node;
  };
  const root = make("DIV", "app");
  const items = [make("LI"), make("LI"), make("LI", ":r1:")];
  items.forEach((item, index) => {
    item.parentElement = root;
    item.previousElementSibling = items[index - 1] ?? null;
    item.nextElementSibling = items[index + 1] ?? null;
  });
  const everything = [root, ...items];
  // A selector matches the elements whose own step text equals its last step, enough for the test.
  const scope: SelectorScope = {
    escape: (name) => name,
    matches: (selector) => {
      const steps = selector.split(" > ");
      return everything.filter((element) => {
        let node: ElementLike | null = element;
        for (let index = steps.length - 1; index >= 0; index -= 1) {
          if (node === null || stepOf(node, scope) !== steps[index]) return false;
          node = node.parentElement;
        }
        return true;
      });
    },
  };
  return { root, items, scope };
}

Deno.test("selector: a stable id is a path of its own; a generated id is not used", () => {
  assert(isStableId("save-button"));
  for (
    const id of [
      ":r1:",
      "radix-_r_3_",
      "react-aria123",
      "item-12345",
      "",
      "1abc",
      "a b",
      "x".repeat(80),
    ]
  ) {
    assert(!isStableId(id), id);
  }
  const { root, items, scope } = tree();
  assertEquals(selectorPath(root, scope), "div#app");
  const [, second, third] = items;
  assert(second !== undefined && third !== undefined);
  assertEquals(selectorPath(second, scope), "li:nth-of-type(2)");
  assertEquals(selectorPath(third, scope), "li:nth-of-type(3)");
});

Deno.test("selector: positions count only siblings with the same tag", () => {
  const { root, items } = tree();
  assertEquals(positionAmongSameTag(root), 0);
  assertEquals(items.map(positionAmongSameTag), [1, 2, 3]);
});

Deno.test("selector: a long chain is cut to the limit from the front", () => {
  const long = "x".repeat(2_000);
  const node: ElementLike = {
    tagName: "DIV",
    id: "",
    parentElement: null,
    previousElementSibling: null,
    nextElementSibling: null,
    getAttribute: (name) => name === "data-testid" ? long.slice(0, 55) : null,
  };
  const scope: SelectorScope = { escape: (name) => name, matches: () => [] };
  const path = selectorPath(node, scope);
  assert(path.length <= FEEDBACK_LIMITS.selector);
  assert(path.endsWith("]"));
});

Deno.test("selector: a hostile attribute value never lands in the path as markup", () => {
  const node: ElementLike = {
    tagName: "DIV",
    id: "",
    parentElement: null,
    previousElementSibling: null,
    nextElementSibling: null,
    getAttribute: (name) => name === "data-testid" ? '"]<script>' : null,
  };
  const scope: SelectorScope = { escape: (name) => name, matches: () => [] };
  assertEquals(selectorPath(node, scope), "div");
});

Deno.test("describe: shortText collapses space, cuts at the limit and never splits a pair", () => {
  assertEquals(shortText("  a \n\t b  ", 10), "a b");
  assertEquals(shortText("abcdef", 4), "abc…");
  assertEquals(shortText("ab\u{1f600}cd", 4).includes("\ud83d"), false);
  for (const edge of TEXT_EDGES) assert(shortText(edge, 20).length <= 20);
  assertEquals(shortText("", 5), "");
});

Deno.test("client: the overlay's configuration comes only from a loopback address with a token", () => {
  const token = "a".repeat(64);
  assertEquals(readConfig(`http://127.0.0.1:41000/overlay.js?token=${token}`), {
    origin: "http://127.0.0.1:41000",
    token,
  });
  for (
    const bad of [
      "",
      "not a url",
      `https://127.0.0.1:41000/overlay.js?token=${token}`,
      `http://evil.example:41000/overlay.js?token=${token}`,
      "http://127.0.0.1:41000/overlay.js",
      "http://127.0.0.1:41000/overlay.js?token=short",
      `http://127.0.0.1:41000/overlay.js?token=${"G".repeat(64)}`,
      ...PATH_ESCAPES,
      ...PROTOTYPE_WORDS,
    ]
  ) assertEquals(readConfig(bad), null, bad);
});

Deno.test("client: a signal is read only in its three forms", () => {
  assertEquals(readSignal('{"type":"hello"}'), { type: "hello" });
  assertEquals(readSignal('{"type":"changed"}'), { type: "changed" });
  assertEquals(readSignal('{"type":"fixed","id":"fb-aaaaaa-abcdef"}'), {
    type: "fixed",
    id: "fb-aaaaaa-abcdef",
  });
  for (
    const bad of [
      null,
      5,
      "",
      "{",
      "[]",
      "null",
      '{"type":"fixed"}',
      '{"type":"fixed","id":5}',
      '{"type":"eval","code":"x"}',
      '{"__proto__":{"type":"changed"}}',
      `{"type":"fixed","id":"${"x".repeat(60)}"}`,
      " ".repeat(600),
    ]
  ) assertEquals(readSignal(bad), null, String(bad));
});

Deno.test("describe: wordsOf puts a space between the text of sibling elements", () => {
  const text = (data: string) => ({ nodeType: 3, data });
  const element = (...childNodes: { nodeType: number }[]) => ({ nodeType: 1, childNodes });
  const panel = element(
    element(text("Scrolling moves the board.")),
    element(text("Scrolling zooms the board.")),
    element(text("PanZoom")),
  );
  assertEquals(
    shortText(wordsOf(panel), 200),
    "Scrolling moves the board. Scrolling zooms the board. PanZoom",
  );
  // Plain text, a comment node and a hostile deep tree are all read without a crash.
  assertEquals(shortText(wordsOf(element(text("a"), { nodeType: 8 }, text("b"))), 20), "ab");
  let deep = element(text("end"));
  for (let level = 0; level < 5_000; level++) deep = element(deep);
  assertEquals(typeof wordsOf(deep), "string");
});

/**
 * @module
 * Pasted HTML read into text with safe formatting (#204, ADR-0121): the marks each field takes,
 * paragraphs, line breaks and lists as a browser lays them out; and the hostile side: scripts,
 * styles and hidden elements giving no text, `javascript:` links giving none, Google Docs' bold
 * wrapper bolding nothing, prototype-named tags, attributes and styles, look-alike characters, ten
 * thousand nested elements walked without overflowing the stack, and text past the limit stopped.
 */
import { STICKY_TEXT } from "#sticky-page";
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_INDENT, TEXT_RICH } from "@notorious/model/blocks";
import { readLink } from "@notorious/protocol";
import { htmlToPasted, type PasteRule } from "../src/editing/pastedHtml.ts";
import { boldWeight, declarationsOf, linkOf } from "../src/editing/pastedLook.ts";
import { withoutControls } from "../src/editing/pastedWriter.ts";
import { body, bodyOf, element, nested, text } from "./pastedNodes.ts";

/**
 * A text block's rule: every mark and lists.
 */
const TEXT_BLOCK: PasteRule = { marks: TEXT_RICH.marks, lists: true, maxLength: 1_000_000 };

/**
 * A sticky's rule: bold, italic, underline, strikethrough and links, no lists.
 */
const STICKY: PasteRule = { marks: STICKY_TEXT.marks, lists: false, maxLength: 1_000_000 };

/**
 * A shape's rule: every mark but a link, no lists.
 */
/**
 * A shape's rule, as the shapes plugin's `SHAPE_RICH` sets it: its marks and no lists.
 */
const SHAPE: PasteRule = {
  marks: ["bold", "italic", "underline", "strike", "color", "highlight"],
  lists: false,
  maxLength: 1_000_000,
};

/**
 * The address the link rule writes for `href`.
 */
function written(href: string): string {
  const read = readLink(href);
  assert(read.ok, href);
  return read.url;
}

/**
 * What `root` pastes as under `rule`, which the test expects to fit.
 */
function pasted(root: ReturnType<typeof body>, rule: PasteRule = TEXT_BLOCK) {
  const result = htmlToPasted(root, rule);
  assert(result !== null, "the paste fits");
  return result;
}

Deno.test("pasted HTML: the issue's paragraph keeps its bold and its link", () => {
  const root = body(
    element(
      "p",
      {},
      "Hi ",
      element("b", {}, "there"),
      " ",
      element("a", { href: "https://x.y" }, "link"),
    ),
  );
  assertEquals(pasted(root), {
    text: "Hi there link",
    marks: [
      { from: 3, to: 8, mark: "bold" },
      { from: 9, to: 13, mark: "link", value: written("https://x.y") },
    ],
    lines: [],
  });
});

Deno.test("pasted HTML: every mark from its tags and from its styles", () => {
  // One letter for each way a mark is written, side by side, so each run is told apart.
  const root = body(
    element("strong", {}, "a"),
    element("em", {}, "b"),
    element("u", {}, "c"),
    element("del", {}, "d"),
    element("strike", {}, "e"),
    element("s", {}, "f"),
    element("span", { style: "font-weight: 700" }, "g"),
    element("span", { style: "font-style:italic" }, "h"),
    element("span", { style: "text-decoration: underline line-through" }, "i"),
    element("span", { style: "text-decoration-line: underline" }, "j"),
    element("a", { href: "mailto:me@example.com" }, "k"),
  );
  assertEquals(pasted(root).marks, [
    { from: 0, to: 1, mark: "bold" },
    { from: 1, to: 2, mark: "italic" },
    { from: 2, to: 3, mark: "underline" },
    { from: 3, to: 6, mark: "strike" },
    { from: 6, to: 7, mark: "bold" },
    { from: 7, to: 8, mark: "italic" },
    { from: 8, to: 10, mark: "underline" },
    { from: 8, to: 9, mark: "strike" },
    { from: 10, to: 11, mark: "link", value: "mailto:me@example.com" },
  ]);
});

Deno.test("pasted HTML: Google Docs' wrapper and lighter weights bold nothing", () => {
  const wrapper = body(
    element("b", { style: "font-weight:normal;", id: "docs-internal-guid-1" }, "abc"),
  );
  assertEquals(pasted(wrapper), { text: "abc", marks: [], lines: [] });
  // Bold set again inside the wrapper is bold.
  const inner = body(
    element(
      "b",
      { style: "font-weight:normal" },
      element("span", { style: "font-weight:700" }, "x"),
    ),
  );
  assertEquals(pasted(inner).marks, [{ from: 0, to: 1, mark: "bold" }]);
  for (const weight of ["400", "lighter", "normal", "500", "100"]) {
    const root = body(element("strong", { style: `font-weight: ${weight} !important` }, "y"));
    assertEquals(pasted(root).marks, [], weight);
  }
  assertEquals(
    ["600", "bold", "bolder", "900", "", "heavy", "NaN"].map((value) => boldWeight(value)),
    [true, true, true, true, null, null, null],
  );
  // Word's own property is not font-weight.
  const word = body(
    element("b", {}, element("span", { style: "mso-bidi-font-weight:normal" }, "w")),
  );
  assertEquals(pasted(word).marks, [{ from: 0, to: 1, mark: "bold" }]);
});

Deno.test("pasted HTML: only web and mail links, read by the link rule", () => {
  const hostile = [
    "javascript:alert(1)",
    " javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "jav\tascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///C:/Windows/system.ini",
    "vbscript:msgbox(1)",
    "/relative/path",
    "page.html",
    "\\\\server\\share",
    "//server/share",
    "https://example.com/\u202Egnp.exe",
    "",
  ];
  for (const href of hostile) {
    const root = body(element("a", { href }, "x"));
    assertEquals(pasted(root), { text: "x", marks: [], lines: [] }, JSON.stringify(href));
  }
  // An a with no address is text, and one inside a link keeps the outer one.
  assertEquals(pasted(body(element("a", {}, "y"))).marks, []);
  const outer = body(
    element("a", { href: "https://a.example" }, element("a", { href: "javascript:x" }, "z")),
  );
  assertEquals(pasted(outer).marks, [{
    from: 0,
    to: 1,
    mark: "link",
    value: written("https://a.example"),
  }]);
  // A look-alike host is stored as the URL standard writes it, in punycode.
  const lookAlike = linkOf(element("a", { href: "https://\u0430pple.com" }));
  assert(lookAlike !== null && lookAlike.includes("xn--"), String(lookAlike));
});

Deno.test("pasted HTML: a field keeps only the marks it takes", () => {
  const root = body(
    element("b", {}, "a"),
    element("a", { href: "https://example.com" }, "b"),
    element("span", { style: "color: red; background: yellow" }, "c"),
  );
  assertEquals(pasted(root, SHAPE).marks, [{ from: 0, to: 1, mark: "bold" }]);
  assertEquals(pasted(root, { ...STICKY, marks: [] }).marks, []);
  assertEquals(pasted(root, STICKY).marks.length, 2);
});

Deno.test("pasted HTML: paragraphs, line breaks and spaces as a browser lays them out", () => {
  // Each tree beside the text a browser shows for it: blocks, breaks, spaces, kept spaces, cells.
  const cases: readonly [ReturnType<typeof body>, string][] = [
    [body(element("p", {}, "a"), element("p", {}, "b")), "a\nb"],
    [body(element("p", {}, "a"), element("p", {}, element("br")), element("p", {}, "b")), "a\n\nb"],
    [body(element("p", {}, "a", element("br")), element("p", {}, "b")), "a\nb"],
    [body(element("p", {}, "a", element("br"), element("br")), element("p", {}, "b")), "a\n\nb"],
    [body("a", element("br"), "b"), "a\nb"],
    [body(element("br"), "b"), "\nb"],
    [body(element("div", {}, element("div", {}, "a")), element("div", {}, "b")), "a\nb"],
    [body("  lots \n of\t\tspace  "), "lots of space"],
    [body(element("p", {}, "  a  "), element("p", {}, "  b")), "a\nb"],
    [body("a", element("b", {}, " b "), "c"), "a b c"],
    [body("a\u00A0\u00A0b"), "a  b"],
    [body(element("pre", {}, "  x\r\n  y\n")), "  x\n  y"],
    [body(element("span", { style: "white-space: pre-wrap" }, "a  b")), "a  b"],
    [body(element("h1", {}, "Title"), "text"), "Title\ntext"],
    [
      body(
        element(
          "table",
          {},
          element("tr", {}, element("td", {}, "a"), element("td", {}, "b")),
          element("tr", {}, element("td", {}, "c")),
        ),
      ),
      "a b\nc",
    ],
    [body(element("hr"), "after"), "after"],
  ];
  for (const [root, expected] of cases) assertEquals(pasted(root).text, expected);
});

Deno.test("pasted HTML: lists in a text block, plain lines in a sticky", () => {
  const root = body(
    element(
      "ul",
      {},
      element("li", {}, "one"),
      element("li", {}, element("p", {}, "two"), element("ol", {}, element("li", {}, "inner"))),
    ),
    element("p", {}, "after"),
  );
  assertEquals(pasted(root), {
    text: "one\ntwo\ninner\nafter",
    marks: [],
    lines: [
      { line: 0, list: "bullet" },
      { line: 1, list: "bullet" },
      { line: 2, list: "ordered", indent: 1 },
    ],
  });
  assertEquals(pasted(root, STICKY), { text: "one\ntwo\ninner\nafter", marks: [], lines: [] });
  // Nesting past the fourth level stays at the fourth; an item outside a list is a bullet.
  const deep = body(nested("ul", 12, element("li", {}, "deep")));
  assertEquals(pasted(deep).lines, [{ line: 0, list: "bullet", indent: MAX_INDENT }]);
  assertEquals(pasted(body(element("li", {}, "lone"))).lines, [{ line: 0, list: "bullet" }]);
  // A line break inside an item starts a plain line; an empty item still makes its line.
  const broken = body(
    element("ul", {}, element("li", {}, "a", element("br"), "b"), element("li", {}, element("br"))),
  );
  assertEquals(pasted(broken), {
    text: "a\nb\n",
    marks: [],
    lines: [{ line: 0, list: "bullet" }, { line: 2, list: "bullet" }],
  });
});

Deno.test("pasted HTML: scripts, styles, frames and hidden elements give no text", () => {
  const root = body(
    element("script", {}, "alert(1)"),
    element("style", {}, "b { color: red }"),
    element("iframe", { src: "https://example.com" }, "frame"),
    element("noscript", {}, "no"),
    element("template", {}, "t"),
    element("img", { src: "x", onerror: "alert(1)" }),
    element("svg", { onload: "alert(1)" }, "s"),
    element("span", { hidden: "" }, "h"),
    element("span", { style: "display:none" }, "d"),
    element("span", { style: "visibility: hidden" }, "v"),
    element("textarea", {}, "area"),
    element("p", { onclick: "alert(1)" }, "kept"),
  );
  assertEquals(pasted(root), { text: "kept", marks: [], lines: [] });
  // Text shaped like markup is characters, never read as HTML again.
  for (const edge of ["<img src=x onerror=alert(1)>", "<script>alert(1)</script>", "&lt;b&gt;"]) {
    assertEquals(pasted(body(element("p", {}, edge))).text, edge);
  }
});

Deno.test("pasted HTML: empty input, comments and odd nodes paste nothing", () => {
  assertEquals(pasted(body()), { text: "", marks: [], lines: [] });
  assertEquals(pasted(body("   \n\t ")), { text: "", marks: [], lines: [] });
  const comment = {
    nodeType: 8,
    nodeName: "#comment",
    nodeValue: "StartFragment",
    firstChild: null,
    nextSibling: null,
  };
  assertEquals(pasted(body(comment, element("p"), element("b"))), {
    text: "",
    marks: [],
    lines: [],
  });
  // A node of a type the walk does not know, holding text, gives none of it.
  const unknown = { ...element("p", {}, "hidden"), nodeType: 7 };
  assertEquals(pasted(body(unknown, text("x"))).text, "x");
});

Deno.test("pasted HTML: ten thousand nested levels walk without overflowing", () => {
  for (const name of ["div", "b", "span", "ul", "li", "font"]) {
    const result = pasted(body(nested(name, 10_000, "deep")), TEXT_BLOCK);
    assertEquals(result.text, "deep", name);
  }
  const bold = pasted(body(nested("b", 10_000, "x")));
  assertEquals(bold.marks, [{ from: 0, to: 1, mark: "bold" }]);
});

Deno.test("pasted HTML: prototype-named tags, attributes and styles are plain names", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const root = body(
        element(word, { [word]: "x", style: `${word}: bold; font-weight: bold` }, word),
        element("a", { href: word, [word]: "https://example.com" }, "a"),
      );
      const result = pasted(root);
      assertEquals(result.text, `${word}a`, word);
      assertEquals(result.marks, [{ from: 0, to: word.length, mark: "bold" }], word);
    }
    const declarations = declarationsOf("__proto__: polluted; constructor: x; font-weight: 700");
    assertEquals(declarations.get("font-weight"), "700");
    assertEquals(Object.getPrototypeOf({}), Object.prototype);
  });
});

Deno.test("pasted HTML: look-alike tags and characters stay text", () => {
  // A full-width b or a Cyrillic one is no bold tag.
  const root = body(element("\uFF42", {}, "w"), element("\u0432", {}, "c"));
  assertEquals(pasted(root), { text: "wc", marks: [], lines: [] });
  // Zero-width and direction characters are kept for the editor to show; controls are left out.
  const hidden = pasted(body("a\u200Bb\u202Ec\u2066d\u0000e\u0007f\u009Fg\tg"));
  assertEquals(hidden.text, "a\u200Bb\u202Ec\u2066defg g");
  assertEquals(withoutControls("a\u0000\u0008\u000B\u001F\u007F\u0085b\t\n"), "ab\t\n");
  // A lone surrogate is kept, for the field's guard to refuse by name.
  assertEquals(pasted(body("x\uD800y")).text, "x\uD800y");
  for (const edge of TEXT_EDGES) {
    const result = htmlToPasted(body(element("p", {}, edge)), TEXT_BLOCK);
    assert(result !== null, JSON.stringify(edge.slice(0, 20)));
  }
});

Deno.test("pasted HTML: text past the limit stops the walk", () => {
  const rule: PasteRule = { ...TEXT_BLOCK, maxLength: 10 };
  assertEquals(htmlToPasted(body("x".repeat(11)), rule), null);
  assertEquals(htmlToPasted(body("x".repeat(10)), rule)?.text, "x".repeat(10));
  // Many pieces past the limit stop the walk at the first piece past it.
  const many = bodyOf(Array.from({ length: 100_000 }, () => element("p", {}, "word")));
  const started = performance.now();
  assertEquals(htmlToPasted(many, rule), null);
  assertFasterThan(performance.now() - started, 50, "stopped early");
});

Deno.test("pasted HTML: five megabytes of web page convert within 200 ms", () => {
  // About five megabytes of HTML as a web page writes it (styles, links, spans) and 800,000
  // characters of text: fifteen thousand paragraphs.
  const paragraphs = Array.from({ length: 15_000 }, (_, index) =>
    element(
      "p",
      { style: "margin: 0; font-family: Arial" },
      "Some text ",
      element("b", {}, `bold ${index}`),
      " and ",
      element("a", { href: `https://example.com/page/${index}` }, "a link"),
      element("span", { style: "font-style:italic" }, " italic words to the end"),
    ));
  const root = bodyOf(paragraphs);
  // The fastest of five runs, so other work on a busy machine does not count against the walk.
  let fastest = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 5; run++) {
    const started = performance.now();
    const result = htmlToPasted(root, TEXT_BLOCK);
    fastest = Math.min(fastest, performance.now() - started);
    assert(result !== null);
    assertEquals(result.text.split("\n").length, 15_000);
  }
  assertFasterThan(fastest, 200, "five megabytes of web page converted");
});

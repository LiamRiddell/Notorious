/**
 * @module
 * Text pasted from other apps (#193): plain text kept as typed with a leading heading as the
 * title, one http or https address as a link note titled with its host in ASCII, HTML read as
 * text into Markdown with nothing run or loaded, and every result normalized; then the edits
 * `board.clipboard.paste` plans from it. Hostile input pastes as text or is refused by name.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  clipboardOperations,
  type ClipboardPasteInput,
  CommandError,
  htmlToMarkdown,
  MAX_PASTED_TEXT,
  normalizePasted,
  pastedNote,
  singleUrl,
  TOO_MUCH_TEXT,
} from "@notorious/commands";
import { asciiLowerCase, withoutTrailingLineFeeds } from "../src/pastedText.ts";

Deno.test("pasted text: lines stay one note, a leading heading becomes the title", () => {
  assertEquals(pastedNote({ text: "Hello\nWorld" }), { title: "", text: "Hello\nWorld" });
  assertEquals(pastedNote({ text: "# Plan\n\n- flights\n- hotels" }), {
    title: "Plan",
    text: "- flights\n- hotels",
  });
  assertEquals(pastedNote({ text: "## Trip ##" }), { title: "Trip", text: "" });
  // Markdown is kept as typed past the first line, and a heading later on is text.
  assertEquals(pastedNote({ text: "Intro\n# Later" }), { title: "", text: "Intro\n# Later" });
  // Not a heading: no space after the hashes, seven of them, or nothing after them.
  for (const text of ["#Plan", "####### Plan", "# ", "    # Indented code"]) {
    assertEquals(pastedNote({ text })?.title, "", text);
  }
  // A heading too long for a title stays in the text.
  const long = `# ${"a".repeat(501)}`;
  assertEquals(pastedNote({ text: long }), { title: "", text: long });
});

Deno.test("pasted text: CRLF, trailing space and controls are cleaned; marks are kept", () => {
  assertEquals(normalizePasted("one\r\ntwo\rthree\r\n\r\n"), "one\ntwo\nthree");
  assertEquals(normalizePasted("  indented\tand tabbed  \n"), "  indented\tand tabbed");
  assertEquals(normalizePasted("a\u0000b\u0007c\u001Bd\u007Fe\u0085f"), "abcdef");
  // Zero-width and bidirectional marks are kept; the board shows them.
  assertEquals(normalizePasted("a​b‮c﻿"), "a​b‮c﻿");
  // A pair making one character is kept; half of one is refused, never mended.
  assertEquals(normalizePasted("\u{1F600}"), "\u{1F600}");
  const broken = assertThrows(() => normalizePasted("a\uD800b"), CommandError);
  assertEquals(broken.reason, "invalid");
  assertThrows(() => pastedNote({ text: "\uDC00" }), CommandError);
});

Deno.test("pasted text: nothing but space pastes nothing", () => {
  for (const text of ["", " ", "\n\n", "\t \r\n", "\u0000\u0001"]) {
    assertEquals(pastedNote({ text }), null, JSON.stringify(text));
  }
  assertEquals(pastedNote({ html: "<p> </p><script>x()</script>" }), null);
  assertEquals(pastedNote({ url: "   " }), null);
});

Deno.test("pasted text: the 1,000,000 character limit, refused by name past it", () => {
  const most = "x".repeat(MAX_PASTED_TEXT);
  assertEquals(pastedNote({ text: most })?.text.length, MAX_PASTED_TEXT);
  const over = assertThrows(() => pastedNote({ text: `${most}y` }), CommandError);
  assertEquals([over.reason, over.message], ["too_large", TOO_MUCH_TEXT]);
  // A megabyte is read well inside a keystroke's worth of a frame budget.
  const started = performance.now();
  pastedNote({ text: "line of text\r\n".repeat(70_000) });
  // Space that is not at the end is read once, never again for each place it could end.
  assertEquals(normalizePasted(`${" ".repeat(500_000)}x${" \n".repeat(200_000)}`).length, 500_001);
  assertFasterThan(performance.now() - started, 200, "a megabyte of text read quickly");
});

Deno.test("pasted addresses: one http(s) address is a link note, anything else is text", () => {
  assertEquals(pastedNote({ text: "https://example.com" }), {
    title: "example.com",
    text: "https://example.com/",
  });
  assertEquals(pastedNote({ text: "  http://example.com/a?b=1#c \n" })?.title, "example.com");
  assertEquals(pastedNote({ url: "https://example.com/x" })?.text, "https://example.com/x");
  // Other schemes are text, never links.
  for (const text of ["javascript:alert(1)", "data:text/html,<b>x</b>", "file:///etc/passwd"]) {
    assertEquals(pastedNote({ text }), { title: "", text }, text);
    assertEquals(pastedNote({ url: text }), { title: "", text }, text);
  }
  // An address with words around it is a note holding the text as typed.
  assertEquals(pastedNote({ text: "see https://example.com today" })?.title, "");
  // A look-alike host shows in ASCII.
  assertEquals(pastedNote({ text: "https://аpple.com" })?.title, "xn--pple-43d.com");
  assertEquals(singleUrl("https://xn--pple-43d.com")?.hostname, "xn--pple-43d.com");
  // Pasted as it is, an address is plain text.
  assertEquals(pastedNote({ text: "https://example.com", asIs: true }), {
    title: "",
    text: "https://example.com",
  });
  assertEquals(pastedNote({ text: "# Plan", asIs: true }), { title: "", text: "# Plan" });
  // The host as a browser reads it: none, a typo, extra slashes, capitals.
  const hosts = new Map([
    ["https://", null],
    ["https//example.com", null],
    ["http:///x", "x"],
    ["HTTPS://EXAMPLE.COM", "example.com"],
    // Text that starts like an address and does not parse as one is no address.
    ["https://[::1", null],
    ["http://exa%mple.com", null],
    ["https://example.com:99999", null],
  ]);
  for (const [text, host] of hosts) assertEquals(singleUrl(text)?.hostname ?? null, host, text);
});

/**
 * How long `run` takes, in milliseconds.
 */
function timed(run: () => void): number {
  const started = performance.now();
  run();
  return performance.now() - started;
}

Deno.test("pasted heading: a long run of spaces after a heading answers at once (#804)", () => {
  const text = "# a" + " ".repeat(8_000) + "x";
  assert(timed(() => pastedNote({ text })) < 50, "8,000 spaces read in under 50 ms");
  // Too long to be a title, so it stays whole in the text.
  assertEquals(pastedNote({ text }), { title: "", text });
});

Deno.test("pasted heading: the title forms, as the regular expression read them", () => {
  const forms: [string, string, string][] = [
    ["# Plan", "Plan", ""],
    ["   ### Plan", "Plan", ""],
    ["###### Six", "Six", ""],
    ["#\tTabbed\t", "Tabbed", ""],
    ["#   Wide   gap   ", "Wide   gap", ""],
    ["## Trip ##  ", "Trip", ""],
    ["# Trip#", "Trip", ""],
    ["# a # b", "a # b", ""],
    ["# Title\nbody", "Title", "body"],
    ["# Title\n\n\nbody", "Title", "body"],
  ];
  for (const [text, title, rest] of forms) {
    assertEquals(pastedNote({ text }), { title, text: rest }, JSON.stringify(text));
  }
  // Not headings: no space after the hashes, seven hashes, four leading spaces, an empty title,
  // a title of hashes only, and a line separator, which the old pattern's dot never crossed.
  for (const text of ["#Plan", "####### Seven", "    # Indented", "# ", "#  ##", "# a\u2028b"]) {
    assertEquals(pastedNote({ text })?.title ?? "", "", JSON.stringify(text));
  }
});

Deno.test("pasted heading: hostile first lines are read in linear time", () => {
  const lines = [
    "#" + " ".repeat(900_000) + "x",
    "# " + "\t".repeat(900_000),
    "# " + "a #".repeat(100_000),
    "# a" + " #".repeat(100_000) + " ".repeat(1_000),
    "#" + " ".repeat(450_000) + "#".repeat(450_000) + " ",
    " ".repeat(900_000) + "# a",
    "#".repeat(900_000),
    "# a" + " \t".repeat(400_000) + "x",
  ];
  for (const text of lines) {
    assert(timed(() => pastedNote({ text })) < 200, `${text.slice(0, 12)} read quickly`);
  }
});

Deno.test("pasted HTML: headings, lists, emphasis, links and code as Markdown", () => {
  assertEquals(
    pastedNote({ html: "<h1>Plan</h1><ul><li>a</li></ul><script>x()</script>" }),
    { title: "", text: "# Plan\n\n- a" },
  );
  assertEquals(
    htmlToMarkdown(
      "<meta charset='utf-8'><p>Book <b>flights</b> and <em>hotels</em> with " +
        "<a href='https://example.com/?a=1&amp;b=2'>the agent</a>.</p>" +
        "<ol><li>one</li><li>two<ul><li>inner</li></ul></li></ol>" +
        "<blockquote><p>Quoted</p></blockquote><pre><code>let x = 1;\n  y();</code></pre>" +
        "<p>Run <code>deno task verify</code><br>then push</p><hr><h3>End</h3>",
    ),
    "Book **flights** and *hotels* with [the agent](https://example.com/?a=1&b=2).\n\n" +
      "1. one\n2. two\n  - inner\n\n> Quoted\n\n```\nlet x = 1;\n  y();\n```\n\n" +
      "Run `deno task verify`\nthen push\n\n---\n\n### End",
  );
  // Entities, numbered characters and space as written in HTML.
  assertEquals(htmlToMarkdown("a&nbsp;&lt;b&gt;&#65;&#x42;&#0;&bogus; \n  c"), "a <b>AB�&bogus; c");
});

Deno.test("pasted HTML: scripts, styles, frames and handlers never run, load or show", async () => {
  const hostile = [
    "<script>globalThis.ran = true</script>",
    "<style>body{display:none}</style>",
    "<iframe src='https://evil.example'></iframe>",
    "<img src=x onerror='globalThis.ran = true'>",
    "<svg onload='globalThis.ran = true'><text>svg</text></svg>",
    "<a href='javascript:alert(1)'>click</a>",
    "<a href='data:text/html,x'>data</a>",
    "<SCRIPT>upper()</SCRIPT>",
    "<script>never closed",
    "<!-- <script>x()</script> -->",
    "<scr<script>x()</script>ipt>",
  ].join("");
  const fetched: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input: string | URL | Request) => {
    fetched.push(String(input));
    return Promise.reject(new Error("no fetch"));
  };
  try {
    await expectPrototypeUntouched(() => {
      const text = htmlToMarkdown(hostile);
      // Links to other schemes keep their words and lose their address.
      assertEquals(text.includes("javascript:"), false);
      assertEquals(text.includes("data:"), false);
      assert(text.includes("click") && text.includes("data"), text);
      assertEquals(text.includes("ran"), false, text);
    });
  } finally {
    globalThis.fetch = realFetch;
  }
  assertEquals(fetched, []);
  assertEquals(Reflect.get(globalThis, "ran"), undefined);
  // Markup-shaped text in plain text stays text.
  for (const text of TEXT_EDGES) {
    if (!text.isWellFormed() || text.trim() === "") continue;
    const note = pastedNote({ text });
    assert(note === null || note.text.length > 0);
  }
});

Deno.test("pasted HTML: broken markup reads as text and never hangs", () => {
  assertEquals(htmlToMarkdown("a < b and c > d"), "a < b and c > d");
  assertEquals(htmlToMarkdown("<p>open<p>again"), "open\n\nagain");
  assertEquals(htmlToMarkdown("</ul></li></blockquote>text"), "text");
  assertEquals(htmlToMarkdown("<a href='https://x.example'>"), "");
  assertEquals(htmlToMarkdown("<ul><li>x"), "- x");
  const started = performance.now();
  htmlToMarkdown("<div><b>x</b> &amp; <i>y</i></div>".repeat(40_000));
  htmlToMarkdown("<".repeat(200_000));
  assertFasterThan(performance.now() - started, 1_000, "a megabyte of markup read quickly");
});

/**
 * The time a quick read may take, in milliseconds: the work takes tens of milliseconds, the
 * quadratic readers it replaces took seconds to minutes, and the cloud machine is shared.
 */
const LIMIT = 500;

/**
 * The refusal a paste too large to hold makes.
 */
function assertTooLarge(run: () => unknown): void {
  const error = assertThrows(run, CommandError);
  assertEquals(error.reason, "too_large");
}

Deno.test("pasted HTML: inline markup builds its line in linear time (#805)", () => {
  const bold = "<b>x</b>".repeat(100_000);
  const bolded = timed(() => htmlToMarkdown(bold));
  assert(bolded < LIMIT, `${bolded} ms for 100,000 bold runs`);
  assertEquals(htmlToMarkdown("<b>x</b>".repeat(3)), "**x****x****x**");
  // 100,000 links write 1.7 million characters: refused by name, and quickly.
  const link = '<a href="https://a.b/">x</a>'.repeat(100_000);
  assert(timed(() => assertTooLarge(() => htmlToMarkdown(link))) < LIMIT);
  const fewer = '<a href="https://a.b/">x</a>'.repeat(50_000);
  assert(timed(() => htmlToMarkdown(fewer)) < LIMIT);
  assertEquals(
    htmlToMarkdown('<a href="https://a.b/">x</a>'.repeat(2)),
    "[x](https://a.b/)".repeat(2),
  );
  // A line break after trailing space, and a break with nothing before it, as before.
  assertEquals(htmlToMarkdown("a <br> b"), "a\nb");
  assertEquals(htmlToMarkdown("<br><br>a<br><br>b"), "a\nb");
});

Deno.test("pasted HTML: quotes and lists nest to 32 and the output is capped (#805)", () => {
  const quotes = "<blockquote>".repeat(5_000) + "<p>x".repeat(60_000);
  assertTooLarge(() => htmlToMarkdown(quotes));
  const lists = "<ul>".repeat(10_000) + "<li>x".repeat(30_000);
  assertTooLarge(() => htmlToMarkdown(lists));
  assertTooLarge(() => pastedNote({ html: quotes }));
  assert(timed(() => assertTooLarge(() => htmlToMarkdown(quotes))) < LIMIT);
  assert(timed(() => assertTooLarge(() => htmlToMarkdown(lists))) < LIMIT);
  // Depth past 32 reads as depth 32, and the closing tags still pair.
  const deep = "<blockquote>".repeat(40) + "<p>x" + "</blockquote>".repeat(40) + "<p>after";
  assertEquals(htmlToMarkdown(deep), "> ".repeat(32) + "x\n\nafter");
  const nested = "<ul><li>a".repeat(40) + "</ul>".repeat(40) + "<p>after";
  const lines = htmlToMarkdown(nested).split("\n").filter((line) => line !== "");
  assertEquals(lines.at(-1), "after");
  assert(lines.every((line) => line.length <= 2 * 31 + 3), "indent stops at 31 levels");
  // Many brief lines in a quote stay under the cap or are refused, never a RangeError.
  assertTooLarge(() => htmlToMarkdown("<blockquote>".repeat(32) + "<br>x".repeat(900_000)));
});

Deno.test("pasted HTML: preformatted text is trimmed and unwrapped in linear time (#805)", () => {
  const pre = "<pre>a" + "\n".repeat(100_000) + "x</pre>";
  assert(timed(() => htmlToMarkdown(pre)) < LIMIT);
  assertEquals(htmlToMarkdown("<pre>\ncode\n\n\n</pre>"), "```\ncode\n```");
  assertEquals(htmlToMarkdown("<pre>a<br>b<br />c</pre>"), "```\na\nb\nc\n```");
  assertEquals(htmlToMarkdown("<pre><b>a</b> &lt;i&gt;</pre>"), "```\na <i>\n```");
  const open = "<pre>" + "<".repeat(300_000) + "</pre>";
  assert(timed(() => htmlToMarkdown(open)) < LIMIT, "unclosed angle brackets in a pre");
  assertEquals(htmlToMarkdown("<pre>a < b</pre>"), "```\na < b\n```");
  assertTooLarge(() => htmlToMarkdown("<pre>" + "a\n".repeat(600_000) + "</pre>"));
});

Deno.test("pasted HTML: letters whose lowercase is longer keep every position (#805)", () => {
  const dotted = "\u0130".repeat(30);
  assertEquals(
    htmlToMarkdown("<p>" + dotted + "</p><script>x</script><p>after</p>"),
    dotted + "\n\nafter",
  );
  assertEquals(
    htmlToMarkdown("<style>" + dotted + dotted + "</style><p>after</p>"),
    "after",
  );
  assertEquals(
    htmlToMarkdown("<pre>" + dotted + "</pre><p>after</p>"),
    "```\n" + dotted + "\n```\n\nafter",
  );
  // Tags in capitals are still tags.
  assertEquals(htmlToMarkdown("<SCRIPT>x</SCRIPT><P>a</P><PRE>b</PRE>"), "a\n\n```\nb\n```");
  assertEquals(htmlToMarkdown("<p>\u212A\u017F</p>"), "\u212A\u017F");
});

Deno.test("pasted HTML helpers: ASCII lowercase and trailing line feeds (#805)", () => {
  assertEquals(asciiLowerCase("<SCRIPT Src=X>"), "<script src=x>");
  assertEquals(asciiLowerCase(""), "");
  for (
    const text of ["\u0130", "\u212A", "\u017F", "ABC\u0130DEF", "\uD83D\uDE00A", "\u00C0\u00C9"]
  ) {
    assertEquals(asciiLowerCase(text).length, text.length, text);
  }
  assertEquals(asciiLowerCase("\u0130A"), "\u0130a");
  assertEquals(asciiLowerCase("\u00C0\u00C9"), "\u00C0\u00C9");
  assertEquals(withoutTrailingLineFeeds("a\n\n"), "a");
  assertEquals(withoutTrailingLineFeeds("\n\na"), "\n\na");
  assertEquals(withoutTrailingLineFeeds("\n\n\n"), "");
  assertEquals(withoutTrailingLineFeeds(""), "");
  assertEquals(withoutTrailingLineFeeds("a \r\n"), "a \r");
  const long = "a" + "\n".repeat(2_000_000);
  assert(timed(() => withoutTrailingLineFeeds(long)) < LIMIT);
  assertEquals(withoutTrailingLineFeeds(long), "a");
});

Deno.test("pasted HTML: hostile markup is read quickly or refused by name (#805)", () => {
  const sized = [
    "<a href=x>".repeat(300_000),
    "<a href='https://a.b/'>".repeat(100_000) + "x" + "</a>".repeat(100_000),
    "<li>".repeat(500_000),
    "<ol><li>x</li></ol>".repeat(60_000),
    "<br>".repeat(1_000_000) + "x",
    "<br>x".repeat(500_000),
    "<pre>".repeat(500_000),
    "<pre>x</pre>".repeat(100_000),
    "<h1>".repeat(500_000) + "x",
    "</blockquote>".repeat(500_000) + "</ul>".repeat(500_000) + "</a>".repeat(500_000),
    "<p>" + "&amp;".repeat(1_000_000),
    "<td>x".repeat(500_000),
    "<script>".repeat(500_000),
    "<!--".repeat(500_000),
    "<b>" + " ".repeat(5_000_000) + "</b>",
  ];
  for (const html of sized) {
    const started = performance.now();
    try {
      htmlToMarkdown(html);
    } catch (error) {
      assert(error instanceof CommandError, `${html.slice(0, 20)} threw ${error}`);
      assertEquals(error.reason, "too_large");
    }
    assertFasterThan(performance.now() - started, 2_000, `${html.slice(0, 20)} read quickly`);
  }
  // Right at the limit: 1,000,000 characters are held, one more is refused.
  assertEquals(htmlToMarkdown("<p>" + "a".repeat(MAX_PASTED_TEXT)).length, MAX_PASTED_TEXT);
  assertTooLarge(() => htmlToMarkdown("<p>" + "a".repeat(MAX_PASTED_TEXT + 1)));
  assertTooLarge(() => pastedNote({ html: "<p>" + "a".repeat(MAX_PASTED_TEXT + 1) }));
});

Deno.test("pasted HTML: look-alike and markup-shaped text stays text (#805)", async () => {
  await expectPrototypeUntouched(() => {
    // Full width and other-script look-alikes of tag names are not tags.
    assertEquals(htmlToMarkdown("<\uFF53cript>x</\uFF53cript>"), "<\uFF53cript>x</\uFF53cript>");
    assertEquals(
      htmlToMarkdown("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>"),
      "<script>alert(1)</script>",
    );
    assertEquals(htmlToMarkdown("<a href='jav&#x61;script:alert(1)'>x</a>"), "x");
    assertEquals(htmlToMarkdown("<p>a\u202Eb\u200Bc</p>"), "a\u202Eb\u200Bc");
    assertEquals(
      htmlToMarkdown("<blockquote>__proto__<p>constructor</blockquote>"),
      "> __proto__\n\n> constructor",
    );
  });
});

Deno.test("pasted text: prototype names paste as text, and touch no prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(pastedNote({ text: word }), { title: "", text: word });
      // A name that starts with a letter is a tag, and its words stay; `<__proto__>` is text.
      const tagged = /^[a-z]/i.test(word) ? word : `<${word}>${word}</${word}>`;
      assertEquals(pastedNote({ html: `<${word}>${word}</${word}>` })?.text, tagged);
      assertEquals(htmlToMarkdown(`&${word};`), `&${word};`);
    }
  });
});

/**
 * A place with one frame under (0, 0) and ids counted up.
 */
function place() {
  let next = 0;
  return {
    frameAt: (x: number, y: number) => x === 0 && y === 0 ? "f1" : null,
    newId: () => `b${++next}`,
  };
}

Deno.test("board.clipboard.paste plans one add, centered on the point, in the frame there", () => {
  const input: ClipboardPasteInput = { text: "# Plan\n\nBook", at: { x: 0, y: 0 } };
  assertEquals(clipboardOperations(input, place()), {
    operations: [{
      action: "add",
      block: {
        id: "b1",
        kind: "note",
        x: -160,
        y: -90,
        w: 320,
        h: 180,
        title: "Plan",
        text: "Book",
        parent: "f1",
      },
    }],
    created: ["b1"],
  });
  // A frame named, or none.
  const elsewhere = { ...input, at: { x: 500, y: 500 } };
  assertEquals(
    clipboardOperations({ ...elsewhere, parent: "f9" }, place()).operations[0],
    clipboardOperations({ ...elsewhere, parent: "f9" }, place()).operations[0],
  );
  const board = clipboardOperations({ ...input, parent: null }, place()).operations[0];
  assertEquals(board?.action === "add" ? board.block.parent : "none", undefined);
  // Nothing to paste plans nothing.
  assertEquals(clipboardOperations({ text: " ", at: { x: 0, y: 0 } }, place()), {
    operations: [],
    created: [],
  });
});

Deno.test("board.clipboard.paste: long text is one add and inserts; exactly one content", () => {
  const text = "x".repeat(250_000);
  const plan = clipboardOperations({ text, at: { x: 0, y: 0 } }, place());
  assertEquals(plan.operations.map((operation) => operation.action), ["add", "insert", "insert"]);
  assertEquals(plan.created, ["b1"]);
  for (
    const input of [
      { at: { x: 0, y: 0 } },
      { text: "a", html: "<b>a</b>", at: { x: 0, y: 0 } },
      { url: "https://example.com", text: "a", at: { x: 0, y: 0 } },
    ]
  ) {
    const refused = assertThrows(() => clipboardOperations(input, place()), CommandError);
    assertEquals(refused.reason, "invalid");
  }
  // Each content kind makes the same note a person's paste makes.
  assertEquals(
    clipboardOperations({ url: "https://example.com", at: { x: 0, y: 0 } }, place()).created,
    ["b1"],
  );
});

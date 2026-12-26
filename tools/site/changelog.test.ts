import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { FormatError } from "@notorious/validation/errors";
import { expandChangelog, readChangelog } from "./changelog.ts";

const FIRST = "## 0.35.3 (2026-12-22)\n\n### The first public alpha\n\n- A canvas.\n";
const TWO =
  `# Changelog\n\n## 0.35.4 (2026-12-23)\n\n### Fixed\n\n- One note\n  over two lines.\n- Two.\n\n### For developers\n\n- A tool.\n\n${FIRST}\n## 0.35.2 (2026-12-20)\n\n### Fixed\n\n- Never public.\n`;

Deno.test("readChangelog: newest first, down to the first public release, without developers' notes", () => {
  assertEquals(readChangelog(TWO), [
    {
      version: "0.35.4",
      day: "2026-12-23",
      groups: [{ name: "Fixed", notes: ["One note over two lines.", "Two."] }],
    },
    {
      version: "0.35.3",
      day: "2026-12-22",
      groups: [],
    },
  ]);
  assertEquals(readChangelog(TWO.replaceAll("\n", "\r\n")), readChangelog(TWO));
});

Deno.test("readChangelog: a changelog it can't read whole is refused, and never cut short in silence", () => {
  for (
    const text of [
      "",
      "# Changelog\n",
      TWO.replace("0.35.3 (", "0.35.33 ("),
      TWO.replace("(2026-12-23)", "(2026-02-31)"),
      TWO.replace("(2026-12-23)", ""),
      TWO.replace("- Two.", "Two."),
      TWO.replace("### Fixed\n\n- One", "- One"),
    ]
  ) assertThrows(() => readChangelog(text), FormatError);
});

Deno.test("expandChangelog: a note keeps its code and web links, and nothing else of it is markup", () => {
  const text =
    `## 0.35.4 (2026-12-23)\n\n### Fixed\n\n- \`a < b\` and [here](https://example.com/x). <script>alert(1)</script> [no](javascript:alert(1)) {{version}}\n\n${FIRST}`;
  const page = expandChangelog("<main><!--changelog--></main>", readChangelog(text));
  assertStringIncludes(page, "<code>a &lt; b</code>");
  assertStringIncludes(page, '<a href="https://example.com/x">here</a>');
  assertEquals(page.includes("<script"), false);
  assertEquals(page.includes('href="javascript'), false);
  assertEquals(page.includes("{{version}}"), false);
  assertStringIncludes(page, 'id="v0.35.4"');
  assertStringIncludes(page, "December 23, 2026");
  assertEquals(expandChangelog("no mark", []), "no mark");
});

Deno.test("expandChangelog: the first alpha has the page's own words, whatever its entry says", () => {
  const worded = FIRST.replace("- A canvas.", "Prose, as the public repository may have it.");
  const page = expandChangelog("<!--changelog-->", readChangelog(worded));
  assertStringIncludes(page, "blog/public-alpha.html");
  assertEquals(page.includes("Prose"), false);
});

Deno.test("the real changelog reads whole, and its newest release is the first on the page", async () => {
  const text = await Deno.readTextFile(new URL("../../CHANGELOG.md", import.meta.url));
  const releases = readChangelog(text);
  assertEquals(releases[0]?.version, /^## (\S+)/m.exec(text)?.[1]);
  assertEquals(releases.at(-1)?.version, "0.35.3");
});

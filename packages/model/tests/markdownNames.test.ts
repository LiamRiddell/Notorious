/**
 * @module
 * The Markdown export names a card with no title by its first words, and keeps the frame it sits
 * in (a theme, say) as a `frame` front matter line (#3984): 40 stickies sorted into frames write
 * 40 files a reader can tell apart, each saying its theme, whether the board or a selection of it is
 * exported. The files a board writes beside its cards keep their own names, and a card's file read
 * back is a note with its words, style and lock. Hostile: path-shaped, huge, look-alike and emoji
 * text, frames that loop or are missing, names that would break the front matter line, and a card
 * whose own words look like front matter.
 */
import "#sticky-kind";
import { assert, assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { assertFasterThan, PROTOTYPE_WORDS } from "#test-kit";
import { AUTO_ANCHOR, type Block, resolveStyle } from "../blocks.ts";
import {
  boardToMarkdown,
  type Connector,
  type ExportFile,
  exportLinks,
  importMarkdown,
  selectedForExport,
  vaultBoardsOf,
} from "../module.ts";
import { firstWords } from "../src/exportFiles.ts";
import { styleFromFrontMatter } from "../src/import.ts";
import { block, boardOf, SAMPLES } from "./kindSamples.ts";
import { definitionOf, KNOWN_KINDS } from "./knownKinds.ts";

/**
 * A frame named `title`, optionally inside another holder.
 */
function frame(id: string, title: string, parent: string | null = null): Block {
  return block({ id, kind: "frame", title, parent, y: -1000 });
}

/**
 * A sticky saying `text`, inside `parent`.
 */
function sticky(id: string, text: string, parent: string | null = null, y = 0): Block {
  return block({ id, kind: "sticky", text, parent, y });
}

Deno.test("40 stickies in 9 frames are 40 files named by their words, each saying its theme", () => {
  const themes = Array.from({ length: 9 }, (_, index) => `Theme ${index + 1}`);
  const frames = themes.map((theme, index) => frame(`f${index}`, theme));
  const stickies = Array.from(
    { length: 40 },
    (_, index) =>
      sticky(`s${index}`, `Idea number ${index} for ${themes[index % 9]}`, `f${index % 9}`, index),
  );
  const files = boardToMarkdown(boardOf([...frames, ...stickies]));
  const written = files.filter((file) => file.name.startsWith("Idea number"));
  assertEquals(written.length, 40);
  assertEquals(files.filter((file) => file.name.startsWith("Untitled")).length, 0);
  assertEquals(new Set(files.map((file) => file.name.toLowerCase())).size, files.length);
  for (const [index, file] of written.entries()) {
    assertEquals(file.name, `Idea number ${index} for ${themes[index % 9]}.md`);
    assertStringIncludes(file.text, `frame: "${themes[index % 9]}"`);
    assert(file.text.startsWith("---\n"), file.text);
  }
});

Deno.test("a card in nested frames, through a group, names them outermost first", () => {
  const files = boardToMarkdown(boardOf([
    frame("a", "Launch"),
    frame("b", "Pricing", "a"),
    block({ id: "g", kind: "group", parent: "b" }),
    sticky("s", "Free tier", "g"),
  ]));
  assertStringIncludes(files[0]?.text ?? "", 'frame: "Launch / Pricing"');
});

/**
 * The frame each file of `files` says its card sat in, by the file's name; null for none.
 */
function framesOf(files: readonly ExportFile[]): Record<string, string | null> {
  return Object.fromEntries(files.map((file) => {
    const line = /^frame: (".*")$/m.exec(file.text);
    return [file.name, line === null ? null : JSON.parse(line[1] ?? "")];
  }));
}

const SORTED = boardOf([
  frame("a", "Launch"),
  frame("b", "Pricing", "a"),
  block({ id: "g", kind: "group", parent: "b" }),
  sticky("free", "Free tier", "g", 1),
  sticky("paid", "Paid tier", "b", 2),
  sticky("date", "Pick a date", "a", 3),
  sticky("loose", "Loose", null, 4),
]);

Deno.test("cards selected without their frame keep it, and only they are written", () => {
  const files = boardToMarkdown(selectedForExport(SORTED, ["free", "date", "loose"]));
  assertEquals(framesOf(files), {
    "Free tier.md": "Launch / Pricing",
    "Pick a date.md": "Launch",
    "Loose.md": null,
  });
  // A selection of a selection still knows the board around it.
  const twice = selectedForExport(selectedForExport(SORTED, ["b"]), ["paid"]);
  assertEquals(framesOf(boardToMarkdown(twice)), { "Paid tier.md": "Launch / Pricing" });
});

Deno.test("an inner frame selected alone still names the frame around it", () => {
  const files = boardToMarkdown(selectedForExport(SORTED, ["b"]));
  assertEquals(framesOf(files), {
    "Free tier.md": "Launch / Pricing",
    "Paid tier.md": "Launch / Pricing",
  });
});

Deno.test("a card in no frame, in an unnamed frame, or under a holder that is gone has no frame line", () => {
  const files = boardToMarkdown(boardOf([
    sticky("loose", "Loose"),
    frame("blank", "   "),
    sticky("inBlank", "In blank", "blank"),
    sticky("orphan", "Orphan", "nowhere"),
  ]));
  for (const file of files) assertFalse(file.text.includes("frame:"), file.text);
});

Deno.test("the frame line sits with the style fields and the lock, in one block of front matter", () => {
  const styled = block({
    id: "s",
    kind: "sticky",
    text: "Pack",
    parent: "f",
    locked: true,
    style: { fill: "#ff0000" },
  });
  const [file] = boardToMarkdown(boardOf([frame("f", "Trip"), styled]));
  const text = file?.text ?? "";
  assertEquals(text.match(/^---$/gm)?.length, 2, text);
  assertStringIncludes(text, 'locked: true\nframe: "Trip"\n---');
  assertStringIncludes(text, "fill: ");
});

Deno.test("a file read back is a note named by its file, with the words, style and lock it had", () => {
  // Every field a note takes, so the front matter is as long as an export writes it.
  const note = definitionOf("note");
  const style = { ...resolveStyle(note, {}), fill: "#ff0000" };
  const files = boardToMarkdown(boardOf([
    frame("f", "Trip"),
    block({ id: "n", kind: "note", text: "Book it", parent: "f", locked: true, style }),
    sticky("s", "Pack the bag", "f", 1),
  ]));
  for (const file of files) assertStringIncludes(file.text, 'frame: "Trip"');
  const read = importMarkdown(files);
  assert(read.ok);
  assertEquals(
    read.blocks.map((made) => [made.kind, made.title, made.text, made.locked, made.parent]),
    [["note", "Book it", "Book it", true, null], [
      "note",
      "Pack the bag",
      "Pack the bag",
      false,
      null,
    ]],
  );
  assertEquals(read.blocks[0]?.style, style);
});

Deno.test("a frame named in control characters is read back whole", () => {
  const name = "\u0001".repeat(300);
  const [file] = boardToMarkdown(boardOf([frame("f", name), sticky("s", "Hello", "f")]));
  assertEquals(styleFromFrontMatter(file?.text ?? "").rest, "Hello\n");
});

Deno.test("a card whose own words look like front matter keeps them as they were typed", () => {
  const words = "---\nfirst\n---\nthen";
  const styled = block({
    id: "t",
    kind: "sticky",
    text: words,
    parent: "f",
    y: 1,
    style: { fill: "#ff0000" },
  });
  const files = boardToMarkdown(boardOf([frame("f", "Trip"), sticky("s", words, "f"), styled]));
  assertEquals(files[0]?.text, `---\nframe: "Trip"\n---\n\n${words}\n`);
  assertEquals(files[1]?.text, `---\nfill: "#ff0000"\nframe: "Trip"\n---\n\n${words}\n`);
  for (const file of files) assertEquals(styleFromFrontMatter(file.text).rest, `${words}\n`);
});

Deno.test("a frame named with quotes, a newline or a backslash is one safe front matter line", () => {
  const name = 'He said "hi"\nand left \\ ---';
  const [file] = boardToMarkdown(boardOf([frame("f", name), sticky("s", "Hello", "f")]));
  const text = file?.text ?? "";
  const lines = text.split("\n");
  assertEquals(lines[0], "---");
  assertEquals(lines.indexOf("---", 1), 2, text);
  assertEquals(JSON.parse((lines[1] ?? "").slice("frame: ".length)), name.replace("\n", "\n"));
});

Deno.test("a frame name is cut to 200 characters and never through an emoji", () => {
  const long = "\u{1F600}".repeat(150);
  const [file] = boardToMarkdown(boardOf([frame("f", long), sticky("s", "Hello", "f")]));
  const line = (file?.text ?? "").split("\n")[1] ?? "";
  const value: string = JSON.parse(line.slice("frame: ".length));
  assertEquals([...value].length, 150);
  assert(value.isWellFormed());
});

Deno.test("holders that loop, or point at each other, end the walk and write what they found", () => {
  const files = boardToMarkdown(boardOf([
    frame("a", "Alpha", "b"),
    frame("b", "Beta", "a"),
    sticky("s", "Loop", "a"),
    ...PROTOTYPE_WORDS.map((word) => sticky(word, `Word ${word}`, word)),
  ]));
  const loop = files.find((file) => file.name === "Loop.md");
  assertStringIncludes(loop?.text ?? "", 'frame: "Beta / Alpha"');
  assertEquals(
    files.filter((file) => file.name.startsWith("Word ")).length,
    PROTOTYPE_WORDS.length,
  );
});

Deno.test("a card with a title keeps it for its name, and one with no words is Untitled", () => {
  const files = boardToMarkdown(boardOf([
    block({ id: "n", kind: "sticky", title: "Kept title", text: "Other words" }),
    sticky("blank", "   \n  "),
    sticky("blank2", ""),
  ]));
  assertEquals(files.map((file) => file.name).sort(), [
    "Kept title.md",
    "Untitled (2).md",
    "Untitled.md",
  ]);
});

Deno.test("two stickies with the same words are numbered, never one over the other", () => {
  const files = boardToMarkdown(
    boardOf([sticky("a", "Same", null, 0), sticky("b", "same", null, 1)]),
  );
  assertEquals(files.map((file) => file.name), ["Same.md", "same (2).md"]);
});

/**
 * The files of a board of `blocks` and a sticky and a titled note named as the file `section` is,
 * by name, with the first line of each.
 */
function besideNamesakes(
  section: string,
  blocks: readonly Block[],
  rest: Partial<Parameters<typeof boardToMarkdown>[0]> = {},
): [string, string][] {
  const board = boardOf([
    sticky("said", section, null, -10),
    block({ id: "titled", kind: "note", title: section.toUpperCase(), text: "Mine", y: -5 }),
    ...blocks,
  ]);
  return boardToMarkdown({ ...board, ...rest })
    .map((file) => [file.name, file.text.split("\n")[0] ?? ""]);
}

Deno.test("a card named as a file the board writes beside its cards is the one numbered", () => {
  const sections = KNOWN_KINDS.flatMap((kind) => {
    const markdown = definitionOf(kind).formats.markdown;
    return "section" in markdown ? [{ kind, section: markdown.section }] : [];
  });
  assert(sections.length >= 3, "the kinds that write into a section");
  for (const { kind, section } of sections) {
    const files = besideNamesakes(section, [block({ id: "x", kind, ...SAMPLES[kind] })]);
    assertEquals(files, [
      [`${section} (2).md`, section],
      [`${section.toUpperCase()} (3).md`, `# ${section.toUpperCase()}`],
      [`${section}.md`, `# ${section}`],
    ]);
  }
});

Deno.test("cards saying Connections, Comments or Mind maps leave those files their names", () => {
  const line: Connector = {
    id: "l",
    from: "said",
    to: "titled",
    fromAnchor: AUTO_ANCHOR,
    toAnchor: AUTO_ANCHOR,
    label: "then",
    z: "",
  };
  const by = { kind: "person", name: "Ana" } as const;
  const message = { id: "m", author: by, text: "Hello", createdAt: 0, mentions: [] };
  const thread = { id: "t", createdBy: by, messages: [message] };
  const written: Record<string, [string, string][]> = {
    Connections: besideNamesakes("Connections", [], { connectors: [line] }),
    Comments: besideNamesakes("Comments", [], {
      comments: [{ ...thread, anchor: { type: "board", x: 0, y: 0 } }],
    }),
    "Mind maps": besideNamesakes("Mind maps", [
      block({ id: "root", kind: "frame", title: "Plan", style: { mapRoot: true } }),
    ]),
  };
  for (const [name, files] of Object.entries(written)) {
    assertEquals(files.map(([file]) => file), [
      `${name} (2).md`,
      `${name.toUpperCase()} (3).md`,
      `${name}.md`,
    ]);
    assertEquals(files[2]?.[1], `# ${name}`);
  }
  // With nothing to list, the words are free for a card.
  assertEquals(besideNamesakes("Connections", [])[0]?.[0], "Connections.md");
});

Deno.test("a board link never names a card's file, only the board it stands for", () => {
  const target = "01JB8Q00000000000000000BGT";
  const vault = (deleted: boolean) =>
    exportLinks(vaultBoardsOf([{ id: target, name: "Budget", project: null, deleted }]));
  const card = block({ id: "x", kind: "boardLink", target });
  const names = (deleted: boolean) =>
    besideNamesakes("budget", [card], { links: vault(deleted) }).map(([name]) => name);
  assertEquals(names(false), ["budget (2).md", "BUDGET (3).md", "Linked boards.md"]);
  // A board in Recently deleted is written as text and links to nothing.
  assertEquals(names(true), ["budget.md", "BUDGET (2).md", "Linked boards.md"]);
});

Deno.test("firstWords takes a mark off only when a space follows it", () => {
  const names: Record<string, string> = {
    "-12% churn since March": "-12% churn since March",
    "#1 complaint: sign in": "#1 complaint: sign in",
    "+1 from Ana": "+1 from Ana",
    "*important* one": "*important* one",
    ">50 seats": ">50 seats",
    "####### seven": "####### seven",
    "###### six": "six",
    "* starred": "starred",
    "+\tadded": "added",
    "> - quoted item": "quoted item",
    ">> - deeper": "deeper",
    "-  # odd": "odd",
  };
  for (const [text, name] of Object.entries(names)) assertEquals(firstWords(text), name);
});

Deno.test("firstWords takes off a task's box, and a link keeps only its words", () => {
  const names: Record<string, string> = {
    "- [ ] Call Ana back": "Call Ana back",
    "* [x] Sent": "Sent",
    "+ [X] Sent": "Sent",
    "- [ ]\nNext line": "Next line",
    "- [y] Not a box": "[y] Not a box",
    "- [ ]No space": "[ ]No space",
    "See [the budget](https://example.com/a)": "See the budget",
    "[Ana](https://example.com/a_(b)) and [Ben](b.md)": "Ana and Ben",
    '- [x](https://example.com "Title")': "x",
    "![A chart](images/chart.png) of sales": "A chart of sales",
    "[](https://example.com)": "[](https://example.com)",
    "[not a link] (really)": "[not a link] (really)",
    "https://example.com/a": "https://example.com/a",
  };
  for (const [text, name] of Object.entries(names)) assertEquals(firstWords(text), name);
});

Deno.test("firstWords passes over lines of marks alone, and a hostile line costs no time", () => {
  for (const text of ["###", "-", "---", "***", "> ", "- - -", "- [ ]", "\n \n", "- > #"]) {
    assertEquals(firstWords(text), "", text);
    assertEquals(firstWords(`${text}\nThe words`), "The words", text);
  }
  const started = performance.now();
  for (const part of ["[", "[a](", "[a]((", "- ", "> ", "# ", "[ ] ", "![", " ", "\n", "[a](x\\"]) {
    firstWords(part.repeat(100_000));
  }
  assertFasterThan(performance.now() - started, 2_000, "eleven hostile texts are named");
});

Deno.test("firstWords takes the first line, drops list and heading marks, and cuts at a word", () => {
  assertEquals(firstWords("Book train to Leeds"), "Book train to Leeds");
  assertEquals(firstWords("\n\n  ## Heading here\nsecond"), "Heading here");
  assertEquals(firstWords("- a list item\n- another"), "a list item");
  assertEquals(firstWords("> quoted"), "quoted");
  assertEquals(firstWords("one   two\t three"), "one two three");
  assertEquals(firstWords(""), "");
  assertEquals(firstWords("###"), "");
  const long = "word ".repeat(30);
  const cut = firstWords(long);
  assert([...cut].length <= 40, cut);
  assertEquals(cut.endsWith(" "), false);
  assertEquals(firstWords("x".repeat(500)).length, 40);
  assertEquals([...firstWords("\u{1F600}".repeat(100))].length, 40);
});

Deno.test("hostile text names a safe file: a path, a device name, look-alikes, a huge line", () => {
  const files = boardToMarkdown(boardOf([
    sticky("a", "../../etc/passwd"),
    sticky("b", "CON"),
    sticky("c", "Аpple pay"),
    sticky("d", "z".repeat(100_000)),
    sticky("e", "<script>alert(1)</script>"),
    sticky("f", "\u202Egnp.exe"),
  ]));
  for (const file of files) {
    assertFalse(/[<>:"/\\|?*]/.test(file.name), file.name);
    assert(file.name.length <= 200, file.name);
    assertFalse(file.name.includes(".."), file.name);
  }
  assertEquals(files.find((file) => file.name.startsWith("etc"))?.name, "etc passwd.md");
  assert(files.some((file) => file.name === "_CON.md"));
});

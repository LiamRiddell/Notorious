/**
 * @module
 * Marks on the cards and over the selection (#170, ADR-0121): a sticky's, a text block's and a
 * shape's card draws its marks as spans of plain text, never markup; a plain card draws exactly as
 * before; and Ctrl+B with blocks selected marks the whole text of each that takes it, as one call.
 */
import { StickyCard } from "#sticky-page";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NO_STYLE, type TextMark } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { MarkedText } from "../src/blocks/shared/markedText.tsx";
import { markCss } from "../src/blocks/shared/markLook.ts";
import { TextCard } from "../src/blocks/text/card.tsx";
import { formatSelection, formatSelectionCall } from "../src/textFormat.ts";
import type { CommandCall } from "../src/edits.ts";

/**
 * A block of `kind` holding `text`, its other fields at defaults.
 */
function block(kind: string, text: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: `${kind}1`,
    kind,
    x: 0,
    y: 0,
    w: 240,
    h: 200,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("marked text: each piece draws the marks over it, lines together", () => {
  const marks: TextMark[] = [
    { from: 0, to: 5, mark: "bold" },
    { from: 2, to: 8, mark: "underline" },
    { from: 2, to: 8, mark: "strike" },
    { from: 9, to: 11, mark: "link", value: "https://x.y/a" },
  ];
  const html = renderToStaticMarkup(<MarkedText text="hello world" marks={marks} />);
  assertStringIncludes(html, '<span style="font-weight:700">he</span>');
  assertStringIncludes(html, "text-decoration-line:underline line-through");
  assertStringIncludes(html, 'title="https://x.y/a"');
  assertStringIncludes(html, 'data-link="https://x.y/a"');
  assertEquals(renderToStaticMarkup(<MarkedText text="plain" />), "plain");
  assertEquals(renderToStaticMarkup(<MarkedText text="abcdef" marks={[]} from={2} />), "cdef");
});

Deno.test("marked text: hostile: markup and stray runs stay text", () => {
  const text = "<img src=x onerror=alert(1)>";
  const html = renderToStaticMarkup(
    <MarkedText
      text={text}
      marks={[{ from: 0, to: 99, mark: "bold" }, { from: -5, to: 2, mark: "italic" }]}
    />,
  );
  assert(!html.includes("<img"));
  assertStringIncludes(html, "&lt;i</span>");
  assertStringIncludes(html, "onerror=alert(1)&gt;");
  // A color is a palette token or a hex code, never CSS of its own.
  assertEquals(markCss("color", "red"), {
    color: "var(--board-color-red)",
    "--mark-color": "var(--board-color-red)",
  });
  assertEquals(markCss("color", "url(x)"), { color: "inherit", "--mark-color": "inherit" });
  assertEquals(markCss("highlight", "#ffff00").backgroundColor, "#ffff00");
});

Deno.test("cards: a sticky and a text block draw their marks; a plain one as before", () => {
  const bold: TextMark[] = [{ from: 0, to: 5, mark: "bold" }];
  for (const kind of ["sticky", "textBlock"]) {
    const marked = renderToStaticMarkup(cardOf(block(kind, "hello world", { marks: bold })));
    assertStringIncludes(marked, '<span style="font-weight:700">hello</span>', kind);
    const plain = renderToStaticMarkup(cardOf(block(kind, "hello world")));
    assert(!plain.includes("font-weight:700"), kind);
  }
  // A titled sticky's marks are counted in its text, after its title.
  const titled = renderToStaticMarkup(
    <StickyCard
      block={block("sticky", "hello world", { title: "Plan", marks: bold })}
      results={[]}
    />,
  );
  assertStringIncludes(titled, '<span style="font-weight:700">hello</span>');
});

/**
 * A kind's card for `shown`.
 */
function cardOf(shown: SceneBlock) {
  if (shown.kind === "sticky") return <StickyCard block={shown} results={[]} />;
  return <TextCard block={shown} results={[]} />;
}

Deno.test("selection format: the whole text of each block that takes the mark, as one call", () => {
  const blocks = [
    block("sticky", "one"),
    block("note", "1 + 2"),
    block("textBlock", "two", { id: "t1", marks: [{ from: 0, to: 3, mark: "bold" }] }),
    block("shape", "", { id: "empty" }),
    block("sticky", "locked", { id: "l1", locked: true }),
  ];
  assertEquals(formatSelectionCall(blocks, "bold"), {
    command: "board.blocks.format",
    input: { ids: ["sticky1", "t1"], mark: "bold", value: true },
  });
  // Bold all through every one: off.
  const allBold = blocks.map((each) => ({
    ...each,
    marks: [{ from: 0, to: each.text.length, mark: "bold" as const }],
  }));
  assertEquals(formatSelectionCall(allBold, "bold")?.input["value"], false);
  // A sticky takes no color, so nothing to call.
  assertEquals(formatSelectionCall([block("sticky", "x")], "color"), null);
  assertEquals(formatSelectionCall([], "bold"), null);
});

Deno.test("selection format: runs nothing when no selected block takes the mark", async () => {
  const runs: (readonly CommandCall[])[] = [];
  const note = block("note", "1 + 2");
  const ports = {
    selection: () => [note.id, "gone"],
    block: (id: string) => (id === note.id ? note : undefined),
    run: (calls: readonly CommandCall[]) => {
      runs.push(calls);
      return Promise.resolve(true);
    },
  };
  await formatSelection(ports, "bold");
  assertEquals(runs, []);
});

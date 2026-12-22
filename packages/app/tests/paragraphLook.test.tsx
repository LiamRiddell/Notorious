/**
 * @module
 * A card's paragraphs read in their own directions (ADR-0311, #1057): the sticky, the shape and
 * the text block draw with the plaintext bidirectional rule, a left alignment is the start of each
 * paragraph, and centered or right alignments stay places on the card. Hostile direction controls
 * stay text.
 */
import { fittedSticky, STICKY, stickyTextStyle } from "#sticky-page";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { EditorState } from "@codemirror/state";
import { EditorView } from "../src/blocks/shared/codemirrorView.ts";
import { EDITOR_BASE } from "../src/blocks/shared/editorBase.ts";
import { NO_STYLE, TEXT } from "@notorious/model/blocks";
import type { SceneBlock } from "@notorious/canvas";
import { cardStyle, PARAGRAPH_LOOK } from "../src/blocks/shared/cardStyle.ts";
import { ListedText } from "../src/blocks/shared/listedText.tsx";
import { FOLLOWS_BLOCK } from "../src/blocks/text/look.ts";
import { TextCard } from "../src/blocks/text/card.tsx";

const LISTED = "שלום\nhello";

function block(kind: string, text: string): SceneBlock {
  return {
    id: "b1",
    kind,
    x: 0,
    y: 0,
    w: 200,
    h: 200,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("paragraph look: plaintext isolates each paragraph from the page's direction", () => {
  assertEquals(PARAGRAPH_LOOK, { unicodeBidi: "plaintext", direction: "ltr" });
  assertStringIncludes(FOLLOWS_BLOCK, "unicode-bidi:plaintext");
});

Deno.test("paragraph look: left is the start of a paragraph for the kinds that draw it so", () => {
  for (const kind of [STICKY, TEXT]) {
    assertEquals(cardStyle(kind, { textAlign: "left" }).textAlign, "start");
    assertEquals(cardStyle(kind, { textAlign: "right" }).textAlign, "right");
    assertEquals(cardStyle(kind, { textAlign: "center" }).textAlign, "center");
  }
});

Deno.test("paragraph look: the sticky's text draws with the rule", () => {
  const sticky = block("sticky", "שלום\nhello");
  assertEquals(stickyTextStyle(fittedSticky(sticky), 200).unicodeBidi, "plaintext");
});

Deno.test("paragraph look: every line of a listed text is a paragraph of its own", () => {
  const html = renderToStaticMarkup(
    <ListedText text={LISTED} lines={[{ line: 0, list: "bullet", indent: 0 }]} />,
  );
  assertEquals(html.match(/unicode-bidi:plaintext/g)?.length, 2);
});

Deno.test("paragraph look: every editor line reads in its own direction", () => {
  const state = EditorState.create({ doc: "שלום\nhello", extensions: EDITOR_BASE });
  assertEquals(state.facet(EditorView.perLineTextDirection), true);
});

Deno.test("hostile: overrides and isolates are drawn as text and never as markup", () => {
  const text = "‮evil⁦<img src=x onerror=alert(1)>⁩‬";
  const html = renderToStaticMarkup(<TextCard block={block("textBlock", text)} results={[]} />);
  assert(!html.includes("<img"));
  assertStringIncludes(html, "‮");
});

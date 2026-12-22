/**
 * @module
 * The board's SVG as the window draws it passes the check the core makes again before the file is
 * written or an agent has it (#1735, ADR-0513): script-shaped text, quotes, control characters,
 * right to left text and emoji in a block are text in the document, never markup, and a picture
 * embedded as a `data:` address is the one address it may hold.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { boardSvgProblem } from "@notorious/diagrams";
import { FALLBACK_THEME, type SceneBlock, selectionSvg, SvgContext } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";

/**
 * A note holding `text`.
 */
function note(text: string): SceneBlock {
  return {
    id: "n1",
    kind: "note",
    x: 0,
    y: 0,
    w: 240,
    h: 160,
    title: "",
    text,
    parent: null,
    collapsed: false,
    z: "a",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
  };
}

Deno.test("hostile: a block's text is text in the board's SVG, and the document passes the check", async () => {
  const hostile = [
    "<script>alert(1)</script>",
    "\"'><img src=x onerror=alert(1)>",
    "a\u0001b\u0007c",
    "\u05e9\u05dc\u05d5\u05dd \u05e2\u05d5\u05dc\u05dd",
    `${String.fromCodePoint(0x1f469, 0x200d, 0x1f467)} ${String.fromCodePoint(0x1f600)}`,
    "javascript:alert(1)",
    "xlink:href=https://example.com",
  ];
  for (const text of hostile) {
    const made = await selectionSvg({ blocks: [note(text)], paths: [], theme: FALLBACK_THEME }, {
      nextFrame: () => Promise.resolve(),
      measure: null,
    });
    assert(made !== null && made !== "too_large");
    assertEquals(boardSvgProblem(made.svg), null, text);
    assertFalse(made.svg.includes("<script") || made.svg.includes("<img"), text);
    const codes = [...made.svg].map((one) => one.codePointAt(0) ?? 0);
    assertFalse(
      codes.some((code) => code < 0x20 && code !== 9 && code !== 10 && code !== 13),
      text,
    );
  }
});

Deno.test("a picture embedded as a data address passes, and any other address in an image is refused", () => {
  const context = new SvgContext();
  const picture = new OffscreenCanvas(8, 8);
  context.drawImage(picture, 0, 0, 8, 8);
  const embedded = context.svg(8, 8, { width: 8, height: 8 }, [
    "data:image/png;base64,iVBORw0KGgo=",
  ]);
  assertEquals(boardSvgProblem(embedded), null);
  const outside = context.svg(8, 8, { width: 8, height: 8 }, ["https://example.com/a.png"]);
  assert(boardSvgProblem(outside) !== null);
  const page = context.svg(8, 8, { width: 8, height: 8 }, ["data:text/html;base64,PHNjcmlwdD4="]);
  assert(boardSvgProblem(page) !== null);
});

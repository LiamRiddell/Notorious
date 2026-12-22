/**
 * @module
 * A shape's text where it sits (#68): the card draws it in the outline's text box at the size the
 * canvas fits it to, clipped with a fade when it does not fit; the editor draws the same frame
 * and lets its text scroll; its field holds 6,000 characters, as its definition says (the shared
 * field's refusal of the 6,001st is `packages/app/tests/shapeTextField.test.ts`); and every way
 * into an edit opens the shape's text, a typed key replacing it.
 */
import "#plugin-words";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { NO_STYLE } from "@notorious/model/blocks";
import { FALLBACK_THEME, type SceneBlock } from "@notorious/canvas/plugin";
import { cardStyle } from "@notorious/app/plugin";
import { MAX_SHAPE_TEXT, SHAPE, SHAPE_RICH } from "../model.ts";
import { ShapeCard, shapeTextStyle } from "../src/shapeCard.tsx";
import { shapeFieldBehavior } from "../src/shapeEditor.tsx";
import { shapeFit } from "../src/shapeDrawing.ts";
import { fittedShape } from "../src/shapeFitted.ts";
import { SHAPE_VIEW } from "../src/shapeView.ts";

/**
 * A shape with its defaults filled in.
 */
function shape(fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id: "s1",
    kind: "shape",
    x: 0,
    y: 0,
    w: 200,
    h: 100,
    title: "",
    text: "Hi",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

Deno.test("shape text: the card draws the size the canvas fits, in the outline's text box", () => {
  const block = shape({ style: { shape: "circle" } });
  const html = renderToStaticMarkup(<ShapeCard block={block} results={[]} />);
  const fit = fittedShape(block);
  assertStringIncludes(html, `data-font-size="${fit.fontSize}"`);
  assertStringIncludes(html, 'data-fit="fits"');
  // Without the page's typefaces, the card and the canvas measure alike.
  assertEquals(fit.fontSize, shapeFit(block, FALLBACK_THEME).fontSize);
  const css = shapeTextStyle(block, fit);
  assertEquals(css.left, fit.box.x);
  assertEquals(css.fontSize, `${fit.fontSize}px`);
  assertEquals(css.maskImage, undefined);
});

Deno.test("shape text: text too long for a set size is clipped with a fade, and scrolls when edited", () => {
  const words = Array.from({ length: 200 }, (_, index) => `word${index}`).join(" ");
  const block = shape({ text: words, w: 80, h: 60, style: { fontSize: 14 } });
  const fit = fittedShape(block);
  assertEquals([fit.fontSize, fit.fits], [14, false]);
  const read = shapeTextStyle(block, fit);
  assert(typeof read.maskImage === "string" && read.maskImage.includes("transparent"));
  assertEquals([read.overflow, read.justifyContent], ["hidden", "flex-start"]);
  const editing = shapeTextStyle(block, fit, true);
  assertEquals([editing.overflow, editing.maskImage], ["auto", undefined]);
  const html = renderToStaticMarkup(<ShapeCard block={block} results={[]} />);
  assertStringIncludes(html, 'data-fit="clipped"');
});

Deno.test("hostile: script-shaped and right-to-left text are drawn as text", () => {
  const text = "שלום <script>alert(1)</script>";
  const html = renderToStaticMarkup(<ShapeCard block={shape({ text })} results={[]} />);
  assert(!html.includes("<script>"));
  assertStringIncludes(html, "unicode-bidi:plaintext", "each paragraph reads in its own direction");
  assertStringIncludes(html, "alert(1)");
  // A 40 by 40 shape still fits its text at a size that is a size.
  assert(fittedShape(shape({ w: 40, h: 40, text: "Long text here" })).fontSize > 0);
});

Deno.test("shape text: the field holds a shape's 6,000 characters and its marks, Tab and Enter", () => {
  const field = shapeFieldBehavior();
  assertEquals(MAX_SHAPE_TEXT, 6_000);
  assertEquals(field.maxLength, MAX_SHAPE_TEXT);
  assertEquals(field.marks, SHAPE_RICH.marks);
  assertEquals([field.tab, field.enter, field.placeholder], ["child", "sibling", ""]);
});

Deno.test("shape text: a double click, Enter and a typed key open the text; a new shape waits selected", () => {
  const editing = SHAPE_VIEW.editing;
  assert(editing !== null);
  assertEquals(editing.fields, ["text"]);
  assertEquals(editing.onEnter, { field: "text", entry: "end" });
  const row = SHAPE_VIEW.definition.interaction;
  // A new shape waits selected, its handles showing, for typing to open its text (T7).
  assertEquals([row.typing, row.onCreate, row.drawToAdd], ["replace", "select", "box"]);
  assertEquals(editing.onPointer({ x: 5, y: 6 }), { entry: "pointer", caret: { x: 5, y: 6 } });
  assertEquals(editing.textSize(shape()), fittedShape(shape()).fontSize);
});

Deno.test("shape text: the card draws its marks as plain spans, and a plain one as before", () => {
  const bold = shape({ text: "hello world", marks: [{ from: 0, to: 5, mark: "bold" }] });
  const marked = renderToStaticMarkup(<ShapeCard block={bold} results={[]} />);
  assertStringIncludes(marked, '<span style="font-weight:700">hello</span>');
  const plain = renderToStaticMarkup(
    <ShapeCard block={shape({ text: "hello world" })} results={[]} />,
  );
  assert(!plain.includes("font-weight:700"));
});

Deno.test("shape text: each paragraph reads in its own direction, left its start", () => {
  const html = renderToStaticMarkup(
    <ShapeCard block={shape({ text: "שלום\nhello" })} results={[]} />,
  );
  assertStringIncludes(html, "unicode-bidi:plaintext");
  assertEquals(cardStyle(SHAPE, { textAlign: "left" }).textAlign, "start");
  assertEquals(cardStyle(SHAPE, { textAlign: "right" }).textAlign, "right");
  // Overrides and isolates are drawn as text, never as markup.
  const evil = "\u202Eevil\u2066<img src=x onerror=alert(1)>\u2069\u202C";
  const drawn = renderToStaticMarkup(<ShapeCard block={shape({ text: evil })} results={[]} />);
  assert(!drawn.includes("<img"));
  assertStringIncludes(drawn, "\u202E");
});

Deno.test("shape text: a shape with no face of its own is set in the canvas face, its own face when named", () => {
  const plain = { w: 200, h: 120, style: NO_STYLE };
  assertEquals(
    shapeTextStyle(plain, shapeFit({ ...plain, text: "Hi" }, FALLBACK_THEME)).fontFamily,
    "var(--font-canvas)",
  );
  const named: Pick<SceneBlock, "w" | "h" | "style"> = {
    w: 200,
    h: 120,
    style: { fontFamily: "mono" },
  };
  const css = shapeTextStyle(named, shapeFit({ ...named, text: "Hi" }, FALLBACK_THEME));
  assert(
    css.fontFamily !== "var(--font-canvas)" && css.fontFamily !== "var(--font-sans)",
    String(css.fontFamily),
  );
});

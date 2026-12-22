/**
 * @module
 * The image's card (#176, #160, ADR-0117, ADR-0265): its close-up card shows a placeholder at its
 * size until its picture is ready, and a card first drawn with its picture ready shows it whole at
 * once; a flipped picture is mirrored about its middle (ADR-0218). Hostile: a picture address
 * shaped like script is only ever an `<img>` source.
 */
import "#plugin-words";
import { assertEquals, assertFalse, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import type { SceneBlock, ScenePicture } from "@notorious/canvas/plugin";
import { NO_STYLE } from "@notorious/model/blocks";
import {
  imageAlternative,
  ImageCard,
  mirrorTransform,
  PLACEHOLDER_ICON_MIN_WIDTH,
  PLACEHOLDER_LINE_MIN_WIDTH,
  PLACEHOLDER_PADDING,
  placeholderParts,
} from "../src/imageCard.tsx";

/**
 * An image with `picture` over it.
 */
function image(picture?: ScenePicture): SceneBlock {
  return {
    id: "i1",
    kind: "image",
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "",
    text: "A harbor",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...(picture === undefined ? {} : { picture }),
  };
}

const READY: ScenePicture = {
  state: "ready",
  bitmap: null,
  url: "blob:http://localhost/harbor",
  color: 0x336699,
};

Deno.test("image card: an image still waiting is a placeholder of its size", () => {
  const html = renderToStaticMarkup(<ImageCard block={image()} results={[]} />);
  assertStringIncludes(html, 'data-state="waiting"');
  assertStringIncludes(html, "width:320px");
  assertStringIncludes(html, "height:200px");
  assertFalse(html.includes("<img"), "no picture yet");
});

Deno.test("image card: a card first drawn with its picture ready shows it whole", () => {
  const html = renderToStaticMarkup(<ImageCard block={image(READY)} results={[]} />);
  assertStringIncludes(html, 'data-state="ready"');
  assertStringIncludes(html, "<img");
  assertFalse(html.includes("opacity"), "it did not wait, so it does not fade");
  assertFalse(html.includes("transition"));
});

Deno.test("image card: hostile: a script-shaped address is only an image source", () => {
  const hostile = { ...READY, url: 'javascript:alert(1)"><script>alert(2)</script>' };
  const html = renderToStaticMarkup(<ImageCard block={image(hostile)} results={[]} />);
  assertFalse(html.includes("<script>"), "the address was escaped");
  assertEquals(html.match(/<img /g)?.length, 1);
});

Deno.test("image card: a flipped picture is mirrored about its middle, and only then", () => {
  assertEquals(mirrorTransform({}), undefined);
  assertEquals(mirrorTransform({ flipX: false, flipY: false }), undefined);
  assertEquals(mirrorTransform({ flipX: true }), "scale(-1, 1)");
  assertEquals(mirrorTransform({ flipY: true }), "scale(1, -1)");
  assertEquals(mirrorTransform({ flipX: true, flipY: true }), "scale(-1, -1)");
});

Deno.test("image card: a ready picture is announced by its alt text, else its name, else Image, never as decorative (#1898)", () => {
  const html = (fields: Partial<SceneBlock>) =>
    renderToStaticMarkup(<ImageCard block={{ ...image(READY), ...fields }} results={[]} />);
  assertStringIncludes(
    html({ text: "Ground floor plan", title: "Site plan" }),
    'alt="Ground floor plan"',
  );
  assertStringIncludes(html({ text: "", title: "Site plan" }), 'alt="Site plan"');
  assertStringIncludes(html({ text: "  ", title: "" }), 'alt="Image"');
  for (const fields of [{ text: "", title: "" }, { text: "\n\t", title: " " }]) {
    assertFalse(html(fields).includes('alt=""'), JSON.stringify(fields));
  }
});

Deno.test("image card: hostile: a script-shaped name is text in the alternative, and a prototype word is a name", () => {
  const hostile = '"><script>alert(1)</script>';
  const html = renderToStaticMarkup(
    <ImageCard block={{ ...image(READY), text: "", title: hostile }} results={[]} />,
  );
  assertFalse(html.includes("<script>"), "the name was escaped");
  for (const word of ["__proto__", "constructor", "toString"]) {
    assertEquals(imageAlternative({ text: "", title: word }), word);
  }
  assertEquals(imageAlternative({ text: "a\n  b", title: "x" }), "a b", "alt text on one line");
});

Deno.test("image card: a placeholder is its block's box, its padding inside, never more than a quarter of its width (#1826)", () => {
  // From the least width an image may have to a hundred times it, and a width of none.
  for (const width of [0, 16, 160, 1600]) {
    const html = renderToStaticMarkup(<ImageCard block={{ ...image(), w: width }} results={[]} />);
    const outer = html.slice(0, html.indexOf('data-image-placeholder=""'));
    assertStringIncludes(outer, width === 0 ? "width:0;" : `width:${width}px`);
    assertStringIncludes(outer, "box-sizing:border-box");
    assertStringIncludes(outer, "overflow:hidden");
    // The card itself has no padding, which no box can be narrower than.
    assertFalse(outer.includes("padding"), `width ${width}: no padding on the card`);
    assertStringIncludes(html, "padding:min(var(--card-padding-board), 25%)");
  }
  assertEquals(PLACEHOLDER_PADDING, "min(var(--card-padding-board), 25%)");
});

Deno.test("image card: a placeholder draws only what fits its width (#1826)", () => {
  assertEquals(placeholderParts(16), { icon: false, line: false }, "a sliver draws neither");
  assertEquals(placeholderParts(PLACEHOLDER_ICON_MIN_WIDTH - 1).icon, false);
  assertEquals(placeholderParts(PLACEHOLDER_ICON_MIN_WIDTH), { icon: true, line: false });
  assertEquals(placeholderParts(PLACEHOLDER_LINE_MIN_WIDTH - 1).line, false);
  assertEquals(placeholderParts(PLACEHOLDER_LINE_MIN_WIDTH), { icon: true, line: true });
  assertEquals(placeholderParts(320), { icon: true, line: true });
  for (const hostile of [Number.NaN, Number.POSITIVE_INFINITY, -5, 0, Number.NEGATIVE_INFINITY]) {
    assertEquals(placeholderParts(hostile).line, false, String(hostile));
  }
  // The sliver's card has no icon and no word to clip, and still names itself for a screen reader.
  const html = renderToStaticMarkup(
    <ImageCard block={{ ...image(), w: 16, h: 320 }} results={[]} />,
  );
  assertFalse(html.includes("<svg"), "no icon");
  assertFalse(html.includes("A harbor</span>"), "no line");
  assertStringIncludes(html, 'aria-label="A harbor"');
});

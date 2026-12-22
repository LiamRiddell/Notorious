/**
 * @module
 * The title bar beside a docked chat column on a window that draws its own frame (ADR-0631, #3704):
 * where the caption buttons are drawn (the bar's end, floated over the column, or none on a native
 * frame), the page property the floated buttons set and take away so the column's island clears
 * them, and the strip above the column that stays the window's to drag.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CAPTION_CLEAR_PROPERTY,
  captionPlacement,
  FloatedCaptions,
  holdCaptionClear,
} from "../src/titleBar.tsx";

/**
 * A stand-in page root that records the properties set on it.
 */
function standIn(): {
  readonly style: Pick<CSSStyleDeclaration, "setProperty" | "removeProperty">;
  readonly held: Map<string, string>;
} {
  const held = new Map<string, string>();
  return {
    held,
    style: {
      setProperty: (name: string, value: string) => void held.set(name, value),
      removeProperty: (name: string) => {
        const was = held.get(name) ?? "";
        held.delete(name);
        return was;
      },
    },
  };
}

Deno.test("caption placement: the bar's end, floated over a column, or none on a native frame", () => {
  assertEquals(captionPlacement(true, 0), "bar");
  assertEquals(captionPlacement(true, 400), "floated");
  assertEquals(captionPlacement(false, 0), "none");
  assertEquals(captionPlacement(false, 400), "none");
  // Hostile widths are no column: the bar keeps its own buttons.
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(captionPlacement(true, bad), "bar", String(bad));
  }
});

Deno.test("the floated captions set the clear property and take it away", () => {
  const root = standIn();
  const release = holdCaptionClear(root);
  assertEquals(root.held.get(CAPTION_CLEAR_PROPERTY), "var(--topbar-height)");
  release();
  assertEquals(root.held.has(CAPTION_CLEAR_PROPERTY), false);
  // Released twice, it changes nothing.
  release();
  assertEquals(root.held.size, 0);
});

Deno.test("the floated captions draw the buttons and a drag strip over the column's width", () => {
  const html = renderToStaticMarkup(
    <FloatedCaptions
      frame={{ maximized: false, inactive: false }}
      width={400}
      send={() => {}}
      onAction={() => {}}
    />,
  );
  assertStringIncludes(html, "data-title-captions");
  assertStringIncludes(html, "data-title-drag");
  assertStringIncludes(html, "width:400px");
  assertStringIncludes(html, "Window controls");
  assert(html.indexOf("data-title-drag") < html.indexOf("Window controls"), "the strip is first");
});

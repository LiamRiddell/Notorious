/**
 * The docked panels' one shell (design specification §4.7, #1711): a panel opening in the same
 * commit another left cross fades and any other slides; the bottom sits `chrome-gap` over the
 * bottom end stack, whatever it measures, and refuses a height that is not one; and the drawn
 * shell has one header (the title, the actions, Close last), the views under it, the body, and
 * its width group's token, with a hostile title drawn as text.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import {
  bottomOf,
  DockedPanel,
  enterOf,
  holdsWords,
  SWAP_WINDOW_MS,
} from "../src/parts/dockedPanel.tsx";

Deno.test("docked panel: one that opens as another leaves cross fades; others slide", () => {
  assertEquals(enterOf(1_000, 1_000), "swap");
  assertEquals(enterOf(1_000 + SWAP_WINDOW_MS - 1, 1_000), "swap");
  assertEquals(enterOf(1_000 + SWAP_WINDOW_MS, 1_000), "slide");
  assertEquals(enterOf(1_000, Number.NEGATIVE_INFINITY), "slide", "the first panel");
  assertEquals(enterOf(1_000, 2_000), "slide", "a clock that went back");
  assertEquals(enterOf(Number.NaN, 1_000), "slide");
});

Deno.test("docked panel: the bottom sits over the bottom end stack, whatever it measures", () => {
  assertEquals(bottomOf(48), "calc(var(--chrome-inset) + 48px + var(--chrome-gap))");
  assertEquals(bottomOf(167.6), "calc(var(--chrome-inset) + 168px + var(--chrome-gap))");
  const resting = "calc(var(--chrome-inset) + var(--island-size) + var(--chrome-gap))";
  for (const height of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertEquals(bottomOf(height), resting, String(height));
  }
  assertEquals(bottomOf(1e9), "calc(var(--chrome-inset) + 10000px + var(--chrome-gap))");
});

/**
 * The shell drawn with a title, an action, views and a body.
 */
function drawn(
  title: string,
  width: "list" | "comments" | "inspector" = "list",
  closeLabel = "Close",
): string {
  return renderToStaticMarkup(
    <DockedPanel
      title={title}
      name="frames-panel"
      width={width}
      actions={<button type="button" data-action="">Present</button>}
      views={<div data-views="" />}
      onClose={() => {}}
      closeLabel={closeLabel}
    >
      <ul data-rows="" />
    </DockedPanel>,
  );
}

Deno.test("docked panel: one header, the title, the actions and Close last, views, the body", () => {
  const html = drawn("Frames");
  assertStringIncludes(html, 'data-frames-panel=""');
  assertStringIncludes(html, 'aria-label="Frames"');
  assertStringIncludes(html, "nui-float");
  assert(html.indexOf("Frames</h2>") < html.indexOf("data-action"));
  assert(html.indexOf("data-action") < html.indexOf("data-docked-close"), "Close is last");
  assert(html.indexOf("data-docked-close") < html.indexOf("data-views"), "views under the header");
  assert(html.indexOf("data-views") < html.indexOf("data-rows"));
  assertStringIncludes(html, "width:var(--sidebar-width)");
  assertStringIncludes(drawn("Comments", "comments"), "width:var(--comments-panel-width)");
  assertStringIncludes(drawn("Activity", "inspector"), "width:var(--inspector-width)");
});

Deno.test("docked panel: a hostile title is text", () => {
  const html = drawn("<img src=x onerror=alert(1)>‮");
  assert(!html.includes("<img"), "markup is escaped");
  assertStringIncludes(drawn("x".repeat(10_000)), "nui-docked-panel__title");
  assertStringIncludes(drawn("__proto__"), 'aria-label="__proto__"');
});

Deno.test("docked panel: the Close button is named by its host, and a hostile name is text", () => {
  assertStringIncludes(drawn("Frames", "list", "Fermer"), "Fermer");
  const html = drawn("Frames", "list", '"><img src=x onerror=alert(1)>\u202e');
  assert(!html.includes("<img"), "markup is escaped");
  assertStringIncludes(drawn("Frames", "list", "x".repeat(10_000)), "data-docked-close");
});

Deno.test("docked panel: a field with words in it keeps its own Escape", () => {
  assertEquals(holdsWords(null), false);
  assertEquals(holdsWords({ value: "x", isContentEditable: true }), false, "not an element");
  assertEquals(holdsWords("__proto__"), false);
});

/**
 * @module
 * The kit Button's unavailable state (#3228, the patch in tools/kitPatches.ts): a button that
 * cannot be used now stays focusable, says so with `aria-disabled` and `data-unavailable`, draws at
 * the one disabled opacity and ignores its press, as the toolbar's unavailable tools do. `disabled`
 * and `loading` keep their own looks, and a hostile value changes nothing.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Nui } from "../kit.ts";
import { DISABLED_CSS } from "../src/kitPressed.ts";
import { UNAVAILABLE_TOOL_CSS } from "../src/kitAmendments.ts";

/**
 * The markup of a Button with the extra props `extra`.
 */
function button(extra: Record<string, unknown>): string {
  return renderToStaticMarkup(createElement(Nui.Button, { children: "Undo", ...extra }));
}

Deno.test("kit Button: unavailable keeps it focusable and says so", () => {
  const markup = button({ unavailable: true });
  assertStringIncludes(markup, 'aria-disabled="true"');
  assertStringIncludes(markup, 'data-unavailable="true"');
  assert(!markup.includes(" disabled"), "native disabled would leave the keyboard order");
  assert(!markup.includes("tabindex"), "no tab stop is removed or added");
});

Deno.test("kit Button: an ordinary, a disabled and a loading button say nothing of unavailable", () => {
  for (const extra of [{}, { disabled: true }, { loading: true }]) {
    assert(!button(extra).includes("data-unavailable"), JSON.stringify(extra));
  }
  // Disabled and loading keep their own states, and unavailable does not add to them.
  assertStringIncludes(button({ disabled: true, unavailable: true }), 'data-disabled="true"');
  assert(!button({ disabled: true, unavailable: true }).includes("data-unavailable"));
  assert(!button({ loading: true, unavailable: true }).includes("data-unavailable"));
  assertStringIncludes(button({ loading: true, unavailable: true }), 'aria-busy="true"');
});

Deno.test("kit Button: the kit's own false words leave it available, and nothing else is read", () => {
  assertStringIncludes(button({ unavailable: "true" }), 'data-unavailable="true"');
  for (const off of ["false", "0", "no", "off", false, 0, null, undefined, ""]) {
    assertEquals(button({ unavailable: off }).includes("data-unavailable"), false, `${off}`);
  }
  // Script-shaped text and prototype names are values of a flag, never markup or a crash.
  for (const odd of ["<script>alert(1)</script>", ...PROTOTYPE_WORDS]) {
    const markup = button({ unavailable: odd });
    assert(!markup.includes("<script>"), `${odd}`);
    assertStringIncludes(markup, 'data-unavailable="true"');
  }
});

Deno.test("kit Button: an unavailable button takes the one disabled look and no press scale", () => {
  assertStringIncludes(DISABLED_CSS, '.nui-button[data-unavailable="true"] > *');
  assertStringIncludes(UNAVAILABLE_TOOL_CSS, '.nui-button)[data-unavailable="true"]');
  // No hover fill: an unavailable outline or ghost button holds its resting fill.
  assertStringIncludes(UNAVAILABLE_TOOL_CSS, '[data-variant="outline"][data-unavailable="true"]');
  assertStringIncludes(UNAVAILABLE_TOOL_CSS, "background: transparent");
  assert(!UNAVAILABLE_TOOL_CSS.includes("pointer-events"), "it keeps the pointer for its tooltip");
});

Deno.test("kit Button: an unavailable icon button of each size is dimmed as a whole and holds its fill", () => {
  for (const size of ["icon", "icon-sm", "icon-lg"]) {
    const markup = button({ unavailable: true, size, icon: "redo-2", children: undefined });
    assertStringIncludes(markup, 'data-unavailable="true"');
    assertStringIncludes(markup, `data-size="${size}"`);
  }
  // An icon button has no label to dim apart, so the button takes the opacity and its glyph none.
  assertStringIncludes(
    UNAVAILABLE_TOOL_CSS,
    '.nui-button[data-unavailable="true"][data-size^="icon"] { opacity: var(--opacity-disabled); }',
  );
  assertStringIncludes(
    UNAVAILABLE_TOOL_CSS,
    '.nui-button[data-unavailable="true"][data-size^="icon"] > * { opacity: 1; }',
  );
});

Deno.test("kit Button: a hostile size or icon on an unavailable button is read as the default, never markup", () => {
  for (const odd of ["<script>alert(1)</script>", ...PROTOTYPE_WORDS, "icon-huge"]) {
    const markup = button({ unavailable: true, size: odd, icon: odd });
    assert(!markup.includes("<script>"), `${odd}`);
    assertStringIncludes(markup, 'data-unavailable="true"');
    assertStringIncludes(markup, 'data-size="default"');
  }
});

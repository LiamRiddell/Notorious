/**
 * @module
 * A SegmentedControl item that cannot apply now (#2962, the patch in tools/kitSegmentedPatches.ts):
 * it stays focusable, says `aria-disabled` and `data-unavailable`, gives its reason as its
 * description and a tooltip, and the one disabled opacity dims its content. `disabled` wins over it,
 * and hostile values change nothing else.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Nui } from "../kit.ts";
import { UNAVAILABLE_TOOL_CSS } from "../src/kitAmendments.ts";
import { PRESSED_CSS } from "../src/kitPressed.ts";

/**
 * The markup of a control whose second item has the extra fields `extra`.
 */
function control(extra: Record<string, unknown>): string {
  return renderToStaticMarkup(
    createElement(Nui.SegmentedControl, {
      label: "Background",
      items: [{ label: "Board", value: "board" }, {
        label: "Transparent",
        value: "clear",
        ...extra,
      }],
    }),
  );
}

/**
 * The opening tag of the item named `words`.
 */
function item(markup: string, words: string): string {
  const at = markup.indexOf(`title="${words}"`);
  const start = markup.lastIndexOf("<button", at);
  return markup.slice(start, markup.indexOf(">", start));
}

Deno.test("segmented item: unavailable stays in the keyboard order and says why", () => {
  const markup = control({ unavailable: true, reason: "A JPG keeps no transparency" });
  const tag = item(markup, "Transparent");
  assertStringIncludes(tag, 'aria-disabled="true"');
  assertStringIncludes(tag, 'data-unavailable="true"');
  assert(!/\sdisabled(?:=|\s|$)/.test(tag), "native disabled would leave the keyboard order");
  assertStringIncludes(markup, 'class="nui-segmented-control__tip"');
  // The reason is the item's description and the tooltip's text.
  const describedBy = /aria-describedby="([^"]+)"/.exec(tag)?.[1] ?? "";
  assertStringIncludes(markup, `id="${describedBy}" hidden="">A JPG keeps no transparency`);
});

Deno.test("segmented item: without a reason there is no tooltip, and an ordinary item says nothing", () => {
  const bare = control({ unavailable: true });
  assertStringIncludes(item(bare, "Transparent"), 'data-unavailable="true"');
  assert(!bare.includes("nui-segmented-control__tip"));
  assert(!bare.includes("aria-describedby"));
  const plain = control({});
  assert(!plain.includes("data-unavailable") && !plain.includes("aria-disabled"));
  // A reason alone does not make an item unavailable.
  assert(!control({ reason: "Because" }).includes("data-unavailable"));
});

Deno.test("segmented item: disabled wins, and the kit's false words leave it available", () => {
  const both = control({ disabled: true, unavailable: true, reason: "No" });
  assert(!both.includes("data-unavailable"));
  assert(!both.includes("nui-segmented-control__tip"));
  for (const off of ["false", "0", "no", "off", false, 0, null, undefined, ""]) {
    assertEquals(control({ unavailable: off }).includes("data-unavailable"), false, `${off}`);
  }
});

Deno.test("segmented item: script-shaped and prototype text is only text", () => {
  const script = control({ unavailable: true, reason: "<script>alert(1)</script>" });
  assert(!script.includes("<script>"));
  assertStringIncludes(script, "&lt;script&gt;");
  for (const word of PROTOTYPE_WORDS) {
    const markup = control({ unavailable: true, reason: word });
    assertStringIncludes(markup, 'data-unavailable="true"');
  }
  // A reason that is not text is dropped, not drawn as "[object Object]".
  assert(!control({ unavailable: true, reason: { toString: () => "x" } }).includes("[object"));
  // Bidi controls in a reason are dropped, so a pasted reason cannot draw itself reversed.
  assert(!control({ unavailable: true, reason: "a‮b" }).includes("‮"));
});

Deno.test("segmented item: dimmed by its content, no hover color or pressed fill, tooltip kept whole", () => {
  assertStringIncludes(
    UNAVAILABLE_TOOL_CSS,
    '.nui-segmented-control__item[data-unavailable="true"] > :not(.nui-segmented-control__tip) { opacity: var(--opacity-disabled); }',
  );
  assertStringIncludes(UNAVAILABLE_TOOL_CSS, "data-tip-hidden");
  assert(!UNAVAILABLE_TOOL_CSS.includes("pointer-events"), "it keeps the pointer for its tooltip");
  // The pressed fill is never drawn on an unavailable item.
  assert(
    !PRESSED_CSS.includes(
      '.nui-segmented-control__item[data-variant="pill"]:not([data-state="active"]):is(:active',
    ),
  );
  assertStringIncludes(
    PRESSED_CSS,
    '[data-variant="pill"]:not([data-state="active"]):not([data-unavailable="true"]):is(:active',
  );
});

Deno.test("segmented item: an unavailable item of the navigation variant is no roving stop", () => {
  const markup = renderToStaticMarkup(
    createElement(Nui.SegmentedControl, {
      variant: "nav",
      label: "Places",
      items: [{ label: "Boards", value: "boards" }, {
        label: "Trash",
        value: "trash",
        unavailable: true,
        reason: "Trash is empty.",
      }],
    }),
  );
  const tag = item(markup, "Trash");
  assertStringIncludes(tag, 'aria-disabled="true"');
  assert(!tag.includes("data-roving") && !tag.includes("tabindex"), "no roving key stop");
  assertStringIncludes(markup, "Trash is empty.");
});

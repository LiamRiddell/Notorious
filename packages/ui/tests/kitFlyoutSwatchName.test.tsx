/**
 * @module
 * The kit's ToolFlyout names the hovered or focused color swatch beside its section's heading
 * (#3235, the patch in tools/kitFlyoutNamePatches.ts): the caption is drawn in the heading of a
 * swatches section only, starts empty, shows only while the flyout is cut to a short window (it
 * scrolls, and a scroll area clips the color-name bubbles), and never lets a hostile color name
 * become markup. The pointer and the focus handlers sit on the swatches' grid.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS } from "#test-kit";
import { Nui } from "../kit.ts";
import { FLYOUT_CSS } from "../module.ts";

/**
 * The markup of a flyout with a swatches section of the color names given and a list section.
 */
function flyout(names: readonly string[]): string {
  const sections = JSON.stringify([
    {
      kind: "swatches",
      label: "Color of preset 1",
      items: names.map((name, at) => ({ id: `c${at}`, color: "board-color-pink", label: name })),
    },
    { kind: "list", label: "Thickness", items: [{ id: "w", label: "1 unit" }] },
  ]);
  return renderToStaticMarkup(<Nui.ToolFlyout sections={sections} />);
}

Deno.test("kit flyout: a swatches heading holds an empty caption and a list heading holds none", () => {
  const markup = flyout(["Pink", "Blue"]);
  assertEquals([...markup.matchAll(/nui-tool-flyout__heading-name/g)].length, 1);
  assertStringIncludes(markup, '<span class="nui-tool-flyout__heading-name"></span>');
  // The heading is read as the group's label, and the swatches keep their own names.
  assertStringIncludes(markup, 'aria-label="Pink"');
  assertStringIncludes(markup, 'aria-label="Blue"');
});

Deno.test("kit flyout: the caption shows only in a flyout cut to the window, where the bubbles are gone", () => {
  const rule = (needle: string) =>
    FLYOUT_CSS.split("\n").find((line) => line.includes(needle)) ?? "";
  assertStringIncludes(rule(".nui-tool-flyout__heading-name { display: none; }"), ":root");
  const shown = rule('[style*="max-height"] .nui-tool-flyout__heading-name');
  assertStringIncludes(shown, "display: block");
  assertStringIncludes(shown, "text-overflow: ellipsis");
  const heading = rule('[data-kind="swatches"] > .nui-tool-flyout__heading');
  assertStringIncludes(heading, "position: sticky");
  // It sticks over the flyout's own padding, so no swatch shows above it.
  assertStringIncludes(heading, "top: calc(var(--flyout-padding) * -1)");
  // The bubbles are still hidden in the same state, so the name is never drawn twice.
  assertStringIncludes(
    FLYOUT_CSS,
    '[style*="max-height"] .nui-tool-flyout__swatch-tip { display: none; }',
  );
});

Deno.test("hostile: a color name with script, markup or a prototype word is text, never markup", () => {
  for (const name of ["<script>alert(1)</script>", '"><img src=x>', ...PROTOTYPE_WORDS]) {
    const markup = flyout([name]);
    assert(!markup.includes("<script>"), name);
    assert(!markup.includes("<img"), name);
    // The caption starts empty whatever the names are: it is filled only by an event.
    assertStringIncludes(markup, '<span class="nui-tool-flyout__heading-name"></span>');
  }
});

Deno.test("kit flyout: a flyout with no swatches draws no caption", () => {
  const sections = JSON.stringify([{
    kind: "list",
    label: "Tools",
    items: [{ id: "a", label: "A" }],
  }]);
  assertEquals(
    renderToStaticMarkup(<Nui.ToolFlyout sections={sections} />).includes("heading-name"),
    false,
  );
});

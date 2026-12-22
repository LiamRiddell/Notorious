import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { ariaKeys, islandTip } from "../src/islandTooltips.tsx";

/**
 * A button as the tooltip reads it: its attributes only.
 */
function button(attributes: Record<string, string>) {
  return {
    getAttribute: (
      name: string,
    ) => (Object.hasOwn(attributes, name) ? attributes[name] ?? null : null),
    hasAttribute: (name: string) => Object.hasOwn(attributes, name),
  };
}

Deno.test("island tooltips: a button's aria keys read as key caps (#1883)", () => {
  assertEquals(ariaKeys("Control+Plus"), "Ctrl +");
  assertEquals(ariaKeys("Control+Minus"), "Ctrl -");
  assertEquals(ariaKeys("Shift+1"), "Shift 1");
  assertEquals(ariaKeys("Meta+K Control+K"), "Mod K", "the first of several");
  for (const none of [null, undefined, "", "   "]) assertEquals(ariaKeys(none), undefined);
  assertEquals(ariaKeys("x".repeat(41)), undefined, "an absurd shortcut shows none");
});

Deno.test("island tooltips: a button says its name and keys; the zoom level names its menu", () => {
  assertEquals(
    islandTip(
      button({ "aria-label": "Zoom in", "aria-keyshortcuts": "Control+Plus" }),
      "Zoom and navigation",
    ),
    {
      label: "Zoom in",
      kbd: "Ctrl +",
    },
  );
  assertEquals(
    islandTip(button({ "aria-label": "100%", "data-level": "100" }), "Zoom and navigation"),
    {
      label: "Zoom and navigation",
      kbd: undefined,
    },
  );
  assertEquals(islandTip(button({}), "x"), null, "a nameless button shows nothing");
  assertEquals(islandTip(button({ "aria-label": "  " }), "x"), null);
});

Deno.test("island tooltips: hostile names stay text and inherited names are no keys", () => {
  for (const text of TEXT_EDGES) {
    const tip = islandTip(button({ "aria-label": text }), "level");
    if (text.trim() !== "") assertEquals(tip?.label, text);
  }
  for (const word of PROTOTYPE_WORDS) assertEquals(ariaKeys(word), word);
});

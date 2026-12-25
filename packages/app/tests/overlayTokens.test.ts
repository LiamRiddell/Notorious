/**
 * The command palette holds no length, color or scrim of its own (design specification §4.8,
 * #1712): its place, scrim, radius and motion are the one overlay sheet's (`OVERLAY_CSS`, in the
 * kit amendments), and it leaves over the one beat of menuExit.ts. The Go to overlay is retired
 * (ADR-0462): the docked navigation panel replaced it.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { KIT_AMENDMENTS_CSS as OVERLAY_CSS } from "@notorious/ui";

const FILES = ["../src/commandPaletteView.tsx"];

Deno.test("palette: no hand-written length, color or scrim", async () => {
  for (const file of FILES) {
    const source = await Deno.readTextFile(new URL(file, import.meta.url));
    const found = source.match(
      // A hex color has a letter in it; an issue number in a comment (#493) has none.
      /\[\d+(\.\d+)?(px|vh|vw|rem)\]|bg-black|#(?=[0-9a-f]*[a-f])[0-9a-f]{3,6}\b|rounded-\[\d/gi,
    );
    assertEquals(found, null, file);
    assertStringIncludes(source, "nui-overlay-backdrop", file);
    assertStringIncludes(source, "holdMenuExit", file);
  }
});

Deno.test("palette: one top, one scrim, one radius, an enter and an exit", () => {
  assertStringIncludes(
    OVERLAY_CSS,
    "padding: calc(var(--overlay-top) - var(--window-cover-top, 0px))",
  );
  assertStringIncludes(
    OVERLAY_CSS,
    "background: var(--scrim); backdrop-filter: blur(var(--blur-scrim))",
  );
  assertStringIncludes(OVERLAY_CSS, "border-radius: var(--radius-2xl)");
  assertStringIncludes(
    OVERLAY_CSS,
    "[data-menu-closing] { animation: nui-overlay-leave var(--duration-swap) var(--ease-exit)",
  );
  assertStringIncludes(OVERLAY_CSS, "scale(var(--scale-dialog-enter))");
  assert(OVERLAY_CSS.includes("prefers-reduced-motion: reduce"));
});

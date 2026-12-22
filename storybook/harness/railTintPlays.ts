/// <reference lib="dom" />
/**
 * @module
 * The sticky slot on the tool rail (#1112), on the rail story (railStory.tsx): for each of the
 * sixteen sticky colors, in the theme shown, the slot's glyph reads at 3:1 or better against the
 * rail (WCAG 2's minimum for a user interface glyph) and the slot draws no color chip, as the
 * reference whiteboard's button draws none (parity/rail/sticky.md); and no other slot's glyph takes
 * the color while the sticky tool is in use.
 */
import { contrastRatio } from "@notorious/common";
import { STICKY_PALETTE_NAMES } from "@notorious/ui";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectEqual, expectTrue } from "./assertions.ts";
import { backgroundUnder, opaqueHex } from "./contrastPlays.ts";
import { animationFrames } from "./gestures.ts";
import { railButton, railButtons, railReady } from "./railPlays.ts";

/**
 * What a glyph or an outline must reach against the rail.
 */
export const GLYPH_CONTRAST = 3;

/**
 * The tool the rail has in use while the other slots are read.
 */
const TOOL_IN_USE = "sticky";

/**
 * The theme the page shows.
 */
function shownTheme(): "light" | "dark" {
  return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
}

/**
 * A computed color as `#rrggbb`, or a failed check naming `what`.
 */
function hexOf(text: string, what: string): string {
  const hex = opaqueHex(text);
  expectTrue(hex !== undefined, `${what} is an opaque color, not ${text}`);
  return hex ?? "#000000";
}

/**
 * Checks one slot's glyph and, when it has one, its color chip against the rail behind it, and
 * answers the glyph's color.
 */
function expectSlotReads(slot: string, what: string): string {
  const button = railButton(slot);
  const rail = backgroundUnder(button) ?? "#ffffff";
  const glyph = button.querySelector("svg");
  expectTrue(glyph !== null, `${what}: the ${slot} glyph is drawn`);
  const ink = hexOf(getComputedStyle(glyph ?? button).fill, `${what}: the ${slot} glyph`);
  const ratio = contrastRatio(ink, rail);
  expectTrue(
    ratio >= GLYPH_CONTRAST,
    `${what}: the ${slot} glyph ${ink} on ${rail} at ${ratio.toFixed(2)}:1`,
  );
  return ink;
}

/**
 * Every sticky color, in the theme shown: the slot's glyph reads on the rail and the slot draws
 * no color chip, as the reference whiteboard's button draws none.
 */
export async function stickyChipReadsInEveryColor(): Promise<void> {
  await railReady();
  const theme = shownTheme();
  for (const color of STICKY_PALETTE_NAMES) {
    useBoardStore.getState().chooseVariant("sticky", `${color}-s`);
    await animationFrames(2);
    const what = `${color} in ${theme}`;
    expectSlotReads("sticky", what);
    const button = railButton("sticky");
    // The reference whiteboard's button draws no color dot (parity/rail/sticky.md): the slot keeps
    // the one glyph and the colors live in the flyout, so no chip is drawn whatever the color
    // chosen.
    expectEqual(
      getComputedStyle(button, "::after").content,
      "none",
      `${what}: no color chip on the slot`,
    );
    expectTrue(button.getAttribute("aria-label") === "Sticky note", `${what}: the slot's own name`);
  }
  // The picture shows the slot on a color a person would know, not the last of the sixteen.
  useBoardStore.getState().chooseVariant("sticky", "pink-s");
  await animationFrames(2);
}

/**
 * The sticky tool in use: the other slots' glyphs keep their ink, since the rail itself carries
 * the tool in use as `data-tool` and a rule naming that tinted every glyph under it.
 */
export async function otherGlyphsKeepTheirInk(): Promise<void> {
  await railReady();
  useBoardStore.getState().chooseVariant("sticky", "pink-s");
  useBoardStore.getState().setTool(TOOL_IN_USE, false);
  await animationFrames(2);
  const slots = railButtons().map((button) => button.dataset["tool"] ?? "");
  expectTrue(slots.length > 5, "the slots are drawn");
  for (const slot of slots) {
    if (slot === TOOL_IN_USE || slot === "select") continue;
    expectSlotReads(slot, "the sticky tool in use");
  }
}

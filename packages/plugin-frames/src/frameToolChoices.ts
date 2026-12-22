/**
 * @module
 * The frame tool's choices (#86): the Frame flyout on the tool rail, a grid of tiles in the
 * reference whiteboard's order, each drawn in its preset's proportions (the kit's `glyph:frame-…`
 * drawings): Custom, A4, Letter, 16:9, 4:3, 1:1, Mobile, Tablet and Desktop. Each choice is a
 * preset's name (ADR-0090), the id the rail remembers as the slot's last choice, so F picks the
 * tool with it again. With a preset, a click places a frame of its size with its top left corner at
 * the pointer; with Custom, a click places the frame's own size about the pointer and a drag draws
 * any size. After them comes Slide (#1893), the reference whiteboard's Slides row as a tile: a 16:9
 * frame, 1920 by 1080, that is the `ratio_16_9` preset like any other, so it joins the presentation
 * order as every frame does and the model gains no kind and no field (docs/product/blocks/frame.md,
 * question 1). The reference whiteboard's Diagram, Engage and Prototype are not offered
 * (docs/open-questions.md).
 */
import {
  FRAME_PRESET_SIZES,
  FRAME_PRESETS,
  type FramePreset,
  type Size,
} from "@notorious/model/blocks";
import { type ToolVariant } from "@notorious/app/plugin";
import { worded } from "./framesWords.ts";

/**
 * Each preset's tile: the kit's drawing in its proportions. Its name in the flyout is the one
 * message `tool.frame` over the preset.
 */
const ICONS: Readonly<Record<FramePreset, string>> = Object.freeze({
  custom: "glyph:frame-custom",
  a4: "glyph:frame-a4",
  letter: "glyph:frame-letter",
  ratio_16_9: "glyph:frame-16-9",
  ratio_4_3: "glyph:frame-4-3",
  ratio_1_1: "glyph:frame-1-1",
  mobile: "glyph:frame-mobile",
  tablet: "glyph:frame-tablet",
  desktop: "glyph:frame-desktop",
});

/**
 * The Slide tile's id, the rail's remembered choice for it: not a preset's name, since a slide is
 * a 16:9 frame.
 */
export const SLIDE_CHOICE = "slide";

/**
 * The size a Slide frame is placed at: 16:9 at 1920 by 1080, a full HD slide.
 */
export const SLIDE_SIZE: Size = Object.freeze({ w: 1920, h: 1080 });

/**
 * Every preset as a tile of the flyout, Custom first.
 */
const PRESET_CHOICES: readonly ToolVariant[] = Object.freeze(
  FRAME_PRESETS.map((preset) =>
    worded<ToolVariant>("tool.frame", {
      id: preset,
      icon: ICONS[preset],
      tile: true,
      compact: true,
    }, { preset })
  ),
);

/**
 * The Slide tile, drawn as the 16:9 frame it places (the kit has no slide drawing yet).
 */
const SLIDE_TILE: ToolVariant = worded<ToolVariant>("tool.frame", {
  id: SLIDE_CHOICE,
  icon: ICONS.ratio_16_9,
  tile: true,
  compact: true,
}, { preset: SLIDE_CHOICE });

/**
 * The Frame flyout's choices: every preset, as tiles, Custom first, then Slide.
 */
export const FRAME_CHOICES: readonly ToolVariant[] = Object.freeze([
  ...PRESET_CHOICES,
  SLIDE_TILE,
]);

/**
 * The flyout's choices that are a preset of their own, which the toolbar's Format menu offers: every
 * tile but Slide, which is the 16:9 preset at a size.
 */
export const FORMAT_PRESET_CHOICES: readonly ToolVariant[] = PRESET_CHOICES;

/**
 * Each preset by its name, for names from outside: a choice the rail remembers is read here, so a
 * prototype word or a name from a newer build places a Custom frame.
 */
const PRESETS: ReadonlyMap<string, FramePreset> = new Map(
  FRAME_PRESETS.map((preset): [string, FramePreset] => [preset, preset]),
);

/**
 * What a frame the tool places with `variant` chosen is made at: the preset and its size (Slide,
 * the 16:9 preset at 1920 by 1080), or undefined for Custom, a choice not made or one that is no preset, which a click places at the
 * frame's own size about the pointer.
 */
export function framePresetFor(
  variant: string | undefined,
): { readonly preset: FramePreset; readonly size: Size } | undefined {
  if (variant === SLIDE_CHOICE) return Object.freeze({ preset: "ratio_16_9", size: SLIDE_SIZE });
  const preset = variant === undefined ? undefined : PRESETS.get(variant);
  if (preset === undefined || preset === "custom") return undefined;
  return Object.freeze({ preset, size: FRAME_PRESET_SIZES[preset] });
}

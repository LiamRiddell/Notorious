/**
 * @module
 * What the Pen flyout's strip holds, in order (ADR-0469, parity/rail/pen.md): the pen and the
 * highlighter, the Smart drawing toggle, the erasers and the lasso, then after a rule the three
 * presets of the tool in use as dots. This file only decides the entries, from the slot's
 * choices, the choice kept, the Smart drawing preference and the pen's presets; railPenStrip.tsx
 * draws them as the kit's tool buttons in a card toolbar 48 wide.
 *
 * ```mermaid
 * flowchart LR
 *   SLOT["The Pen slot's choices"] --> ENTRIES["penStripEntries"]
 *   KEPT["The choice kept, Smart drawing, the presets"] --> ENTRIES
 *   ENTRIES --> STRIP["railPenStrip.tsx: tools, a rule, preset dots"]
 * ```
 */
import { PEN_PRESET_COUNT } from "@notorious/protocol";
import {
  colorWords,
  drawsWithPreset,
  presetId,
  type PresetView,
  swatchColor,
} from "./blocks/shared/penPresets.ts";
import type { ToolVariant } from "./blocks/shared/contract.ts";
import { translate } from "./language.ts";
import { SMART_ICON, SMART_ROW } from "./railSmart.ts";
import type { RailSlot } from "./toolSlots.ts";

/**
 * The size token a preset dot is drawn at, from its thickness: the dot grows with the line it
 * stands for, from `space-2` (8) to `space-6` (24, the glyph's own size).
 */
export type DotSize = "space-2" | "space-3" | "space-4" | "space-5" | "space-6";

/**
 * A preset's dot size: 2 or thinner is `space-2`, up to 4 `space-3`, up to 8 `space-4`, up to 16
 * `space-5`, and anything thicker (or no number at all, which reads as the thinnest) the rest.
 */
export function dotSize(width: number): DotSize {
  if (!(width > 2)) return "space-2";
  if (width <= 4) return "space-3";
  if (width <= 8) return "space-4";
  if (width <= 16) return "space-5";
  return "space-6";
}

/**
 * A tool button of the strip: a choice of the slot, or the Smart drawing toggle.
 */
export interface StripTool {
  readonly kind: "tool";
  /**
   * The choice's id, or the toggle's (`SMART_ROW`).
   */
  readonly id: string;
  readonly icon: string;
  readonly label: string;
  /**
   * The key its tooltip shows.
   */
  readonly key?: string;
  /**
   * Whether the choice is the one in use, or the toggle is on.
   */
  readonly active: boolean;
  /**
   * Whether it is a switch rather than a choice: it keeps the strip open and says its state.
   */
  readonly toggle: boolean;
}

/**
 * A preset dot of the strip.
 */
export interface StripPreset {
  readonly kind: "preset";
  readonly id: string;
  readonly slot: number;
  /**
   * Its words: its number, its color and its thickness.
   */
  readonly label: string;
  /**
   * The ink as the theme draws it.
   */
  readonly color: string;
  readonly size: DotSize;
  readonly active: boolean;
}

/**
 * The rule between the tools and the presets.
 */
export interface StripRule {
  readonly kind: "rule";
}

/**
 * One part of the strip.
 */
export type StripEntry = StripTool | StripPreset | StripRule;

/**
 * What the strip is drawn from.
 */
export interface StripInput {
  /**
   * The choice kept for the slot, or undefined for none (the first choice is then the one in use).
   */
  readonly value: string | undefined;
  /**
   * Whether Smart drawing is on, or undefined when the rail cannot set it: then the toggle is
   * left out.
   */
  readonly smart: boolean | undefined;
  /**
   * The presets of the tool in use, or undefined for none: then there are no dots and no rule.
   */
  readonly presets: PresetView | undefined;
}

/**
 * The key a choice's tooltip shows: its own, or for the slot's first choice the key of the slot
 * itself (P picks the pen).
 */
function keyOf(slot: RailSlot, index: number): string | undefined {
  const choice = slot.variants[index];
  return choice?.key ?? (index === 0 ? slot.face("select").key : undefined);
}

/**
 * The strip's tool buttons: the choices that draw with a preset, the Smart drawing toggle when
 * the slot has one and the rail can set it, then the other choices (the erasers, the lasso).
 */
function toolEntries(slot: RailSlot, input: StripInput, current: string): StripTool[] {
  const choices = slot.variants.flatMap((choice, index) =>
    choice.flyout === false ? [] : [{ choice, index }]
  );
  const tool = ({ choice, index }: { choice: ToolVariant; index: number }) => {
    const key = keyOf(slot, index);
    return {
      kind: "tool" as const,
      id: choice.id,
      icon: choice.icon,
      label: choice.label,
      ...(key === undefined ? {} : { key }),
      active: choice.id === current,
      toggle: false,
    };
  };
  // The choices that draw with a preset come first, then the toggle, then the erasers and the lasso.
  const drawing = choices.filter(({ choice }) => drawsWithPreset(choice.id)).map(tool);
  const rest = choices.filter(({ choice }) => !drawsWithPreset(choice.id)).map(tool);
  const smart: StripTool[] = slot.smart === undefined || input.smart === undefined ? [] : [{
    kind: "tool",
    id: SMART_ROW,
    icon: SMART_ICON,
    label: slot.smart,
    active: input.smart,
    toggle: true,
  }];
  return [...drawing, ...smart, ...rest];
}

/**
 * The strip's preset dots for the tool in use. The chosen preset is marked only while the tool in
 * use draws with one: with an eraser or the lasso picked, none is.
 */
function presetEntries(view: PresetView, drawing: boolean): StripPreset[] {
  const chosen = view.presets.chosen[view.tool];
  return view.presets[view.tool].slice(0, PEN_PRESET_COUNT).map((preset, slot) => ({
    kind: "preset" as const,
    id: presetId(slot),
    slot,
    label: translate("pen.preset", {
      number: slot + 1,
      color: colorWords(preset.color),
      width: preset.width,
    }),
    color: swatchColor(preset.color, view.theme),
    size: dotSize(preset.width),
    active: drawing && chosen === slot,
  }));
}

/**
 * The strip's parts, top to bottom: the tools, then a rule and the presets when there are any.
 */
export function penStripEntries(slot: RailSlot, input: StripInput): StripEntry[] {
  const current = input.value ?? slot.variants[0]?.id ?? "";
  const tools = toolEntries(slot, input, current);
  if (input.presets === undefined) return tools;
  const dots = presetEntries(input.presets, drawsWithPreset(current));
  return dots.length === 0 ? tools : [...tools, { kind: "rule" }, ...dots];
}

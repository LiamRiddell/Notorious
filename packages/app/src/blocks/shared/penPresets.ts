/**
 * @module
 * The pen's presets on the page (#1100, ADR-0295): what the Pen flyout shows and what a line the
 * pen draws takes. The core keeps the presets on this device and the app's state carries them;
 * this file reads them through a source the app connects, so a kind's view, which may import
 * neither the store nor the protocol, can still draw with the chosen preset. The Pen flyout is
 * an icon strip (railPenStrip.tsx) that ends with the pen's or the highlighter's three presets
 * as dots (a press chooses one, a second press on it within 500 ms, or Right on it, opens the
 * editor of its color and thickness); the editor is a second flyout of colors and thicknesses,
 * and the Pressure row, that changes the preset as each is chosen.
 *
 * ```mermaid
 * flowchart LR
 *   STATE["The app's state: penPresets"] -->|"connectPenPresets"| SOURCE["currentPenPresets"]
 *   SOURCE --> STYLE["penStyleFor: the next line's ink and width"]
 *   SOURCE --> SECTIONS["editorSections"]
 *   SECTIONS --> FLYOUT["The Pen flyout and its editor"]
 *   FLYOUT -->|"app.pen.preset.select, set; app.pen.pressure.set (held back, ADR-0421)"| CORE["The core"]
 * ```
 */
import {
  type BlockStyle,
  BOARD_COLORS,
  type BoardColor,
  colorLabel,
  PEN_TOOLS,
  type PenTool,
} from "@notorious/model/blocks";
import {
  DEFAULT_PEN_PRESETS,
  PEN_PRESET_COUNT,
  type PenPreset,
  type PenPresets,
} from "@notorious/protocol";
import { penInkColor } from "@notorious/common";
import { BOARD_PALETTE, COLOR_TOKENS, type ThemeName } from "@notorious/ui";
import type { NuiFlyoutSection } from "@notorious/ui/kit";
import { commandIsShown } from "../pluginRows.ts";
import { translate } from "./worded.ts";

/**
 * Where the presets are read from: the app's state, connected by the app.
 */
type PresetSource = () => PenPresets | undefined;

/**
 * The presets until the app connects its state: the defaults.
 */
let source: PresetSource = () => undefined;

/**
 * Connects the presets to the app's state; the previous source is replaced.
 */
export function connectPenPresets(read: PresetSource): void {
  source = read;
}

/**
 * The presets in use: the app's, or the defaults while it has none (an older core, a test).
 */
export function currentPenPresets(): PenPresets {
  return source() ?? DEFAULT_PEN_PRESETS;
}

/**
 * The tool each name stands for, for names from outside: a prototype word is no tool.
 */
const TOOLS: ReadonlyMap<string, PenTool> = new Map(
  PEN_TOOLS.map((tool): [string, PenTool] => [tool, tool]),
);

/**
 * The tool a flyout choice draws with: the highlighter for it, the pen for any other, the erasers
 * and the lasso included.
 */
export function presetToolOf(variant: string | undefined): PenTool {
  return (variant === undefined ? undefined : TOOLS.get(variant)) ?? "pen";
}

/**
 * Whether a flyout choice draws with a preset (the pen, the highlighter) rather than erases or
 * selects.
 */
export function drawsWithPreset(variant: string): boolean {
  return TOOLS.has(variant);
}

/**
 * The style a line takes from `preset` drawn with `tool`: the tool, the ink (the theme's own for
 * `auto`) and the width.
 */
export function penStyleOf(tool: PenTool, preset: PenPreset): BlockStyle {
  return Object.freeze({
    pen: tool,
    ...(preset.color === "auto" ? {} : { border: preset.color }),
    borderWidth: preset.width,
  });
}

/**
 * The style a line takes for the flyout choice in use: the chosen preset of its tool.
 */
export function penStyleFor(variant: string | undefined): BlockStyle {
  const tool = presetToolOf(variant);
  const presets = currentPenPresets();
  const preset = presets[tool][presets.chosen[tool]] ?? DEFAULT_PEN_PRESETS[tool][0];
  return penStyleOf(tool, preset ?? { color: "auto", width: 4 });
}

/**
 * The id of a preset swatch in the flyout: a colon makes it no choice's id.
 */
export function presetId(slot: number): string {
  return `preset:${slot}`;
}

/**
 * The preset an id names, or null for any other id (a choice, a row, a number past the third).
 */
export function presetOfId(id: string): number | null {
  const match = /^preset:([0-9])$/.exec(id);
  const slot = match === null ? NaN : Number(match[1]);
  return slot < PEN_PRESET_COUNT ? slot : null;
}

/**
 * The editor's row that turns the pen's pressure on or off.
 */
export const PRESSURE_ROW = "pen:pressure";

/**
 * The editor's row that goes back to the flyout.
 */
export const DONE_ROW = "edit:done";

/**
 * How long two presses on one preset are one double press, in milliseconds.
 */
export const DOUBLE_PRESS = 500;

/**
 * A preset's color as the theme draws it, for its swatch: the ink the canvas draws the stroke in
 * (parity_16). `auto` is the theme's foreground; a palette color keeps its own hue in both themes and
 * stands out on the board (`penInkColor`), the neutrals adapting; a hex code is itself.
 */
export function swatchColor(color: string, theme: ThemeName): string {
  if (color === "auto") return COLOR_TOKENS.foreground[theme];
  const named = BOARD_COLORS.find((known) => known === color);
  if (named === undefined) return color;
  const swatch = BOARD_PALETTE[theme][named];
  const board = COLOR_TOKENS.canvas[theme];
  return penInkColor(swatch.fill, swatch.ink, board);
}

/**
 * A color's words: the palette's name, or "Theme ink" for `auto`, or the hex for a custom one.
 */
export function colorWords(color: string): string {
  if (color === "auto") return translate("pen.ink");
  const named = BOARD_COLORS.find((known) => known === color);
  return named === undefined ? color : colorLabel(named);
}

/**
 * What the Pen flyout needs to show its presets and their editor.
 */
export interface PresetView {
  readonly presets: PenPresets;
  readonly tool: PenTool;
  readonly theme: ThemeName;
}

/**
 * The thicknesses the editor offers, in board units.
 */
export const EDIT_WIDTHS: readonly number[] = Object.freeze([1, 2, 3, 4, 6, 8, 12, 16, 24]);

/**
 * The id of an editor color row.
 */
export function colorId(color: string): string {
  return `color:${color}`;
}

/**
 * The id of an editor thickness row.
 */
export function widthId(width: number): string {
  return `width:${width}`;
}

/**
 * What an editor row sets: a color, a thickness, or nothing for another id.
 */
export function readEdit(
  id: string,
): { readonly color: string } | { readonly width: number } | null {
  if (id.startsWith("color:")) {
    const color = id.slice("color:".length);
    const known = color === "auto" || BOARD_COLORS.some((name) => name === color);
    return known ? { color } : null;
  }
  const match = /^width:([1-9][0-9]?)$/.exec(id);
  const width = match === null ? NaN : Number(match[1]);
  return EDIT_WIDTHS.includes(width) ? { width } : null;
}

/**
 * The editor's sections for preset `slot` of `tool`: its color among the palette's, its
 * thickness, the pen's Pressure (a switch for the pen as a whole, kept with the presets) and Done.
 * The color and the thickness it has now are the current rows.
 */
export function editorSections(view: PresetView, slot: number): NuiFlyoutSection[] {
  const { presets, tool, theme } = view;
  const preset = presets[tool][slot] ?? DEFAULT_PEN_PRESETS[tool][0];
  const names: readonly (BoardColor | "auto")[] = ["auto", ...BOARD_COLORS];
  return [
    // First the colors: the theme ink, then the palette.
    {
      kind: "swatches",
      label: translate("pen.edit.color", { number: slot + 1 }),
      items: names.map((name) => ({
        id: colorId(name),
        color: swatchColor(name, theme),
        label: colorWords(name),
      })),
    },
    // Then the thicknesses, the one the preset has now marked Chosen.
    {
      kind: "list",
      label: translate("pen.edit.width"),
      items: EDIT_WIDTHS.map((width) => ({
        id: widthId(width),
        icon: "minus",
        label: translate("pen.edit.units", { width }),
        ...(preset?.width === width ? { hint: translate("pen.edit.chosen") } : {}),
      })),
    },
    // Pressure and Done: the pressure row says On or Off in the shortcut's place. While the
    // feature that turns it on and off is held back (ADR-0421), only Done is drawn.
    {
      kind: "list",
      items: [
        ...(commandIsShown("app.pen.pressure.set")
          ? [{
            id: PRESSURE_ROW,
            icon: "pen-line",
            label: translate("pen.pressure"),
            hint: translate(presets.pressure ? "pen.on" : "pen.off"),
          }]
          : []),
        { id: DONE_ROW, icon: "check", label: translate("pen.edit.done") },
      ],
    },
  ];
}

/**
 * The id the editor shows as current: the preset's color swatch.
 */
export function editorValue(view: PresetView, slot: number): string {
  const preset = view.presets[view.tool][slot];
  return colorId(preset?.color ?? "auto");
}

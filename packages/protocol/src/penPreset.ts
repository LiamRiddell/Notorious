/**
 * @module
 * The pen's presets (#1100, ADR-0295): three for the pen and three for the highlighter, each a
 * color and a thickness, as the reference whiteboard's Pen flyout keeps them. The last preset
 * chosen for each tool and whether the pen reads pressure are kept with them. The core keeps all of
 * it on this device, in the app data folder, never in a vault and never synced; the Pen flyout
 * reads it from the app's state and changes it through `app.pen.preset.select`,
 * `app.pen.preset.set` and
 * `app.pen.pressure.set`, so an agent can pick or edit a preset too.
 *
 * ```mermaid
 * flowchart LR
 *   FLYOUT["The Pen flyout"] -->|"select, set, pressure"| CORE["The core: pen.presets"]
 *   AGENT["An agent"] -->|"the same commands"| CORE
 *   CORE -->|"the app's state: penPresets"| PAGE["The page"]
 *   PAGE --> INK["The next line takes the chosen preset's color and thickness"]
 * ```
 */
import type { InferReadonly } from "@notorious/validation";
import { boolean, list, number, object, oneOf, text } from "./schema.ts";
import { PEN_TOOLS } from "./style.ts";

/**
 * How many presets each tool keeps.
 */
export const PEN_PRESET_COUNT = 3;

/**
 * The thinnest and the thickest a preset's line is, in board units: a drawing's own limits.
 */
export const PEN_PRESET_WIDTHS = Object.freeze({ min: 1, max: 24 });

/**
 * A preset's color in shape: `auto` (the theme's ink), a board palette color's name or `#rrggbb`
 * in lower case. Which names the palette has is checked where the preset is kept.
 */
export const PEN_PRESET_COLOR = text({
  max: 24,
  pattern: /^(?:auto|#[0-9a-f]{6}|[a-z]+(?:_[a-z]+)*)$/,
  description: "auto, a board palette color's name (light_yellow) or #rrggbb in lower case",
});

/**
 * A preset's thickness: a whole number of board units, as a drawing's own width.
 */
export const PEN_PRESET_WIDTH = number({
  ...PEN_PRESET_WIDTHS,
  whole: true,
  description: "The line's thickness in board units, 1 to 24",
});

/**
 * One preset: the ink and the thickness of the line it draws.
 */
export const PEN_PRESET = object({ color: PEN_PRESET_COLOR, width: PEN_PRESET_WIDTH });

/**
 * One preset, typed.
 */
export type PenPreset = InferReadonly<typeof PEN_PRESET>;

/**
 * Which of a tool's presets: 0, 1 or 2.
 */
export const PEN_PRESET_SLOT = number({
  min: 0,
  max: PEN_PRESET_COUNT - 1,
  whole: true,
  description: "Which of the tool's three presets, 0 to 2",
});

/**
 * The tool a preset belongs to.
 */
export const PEN_PRESET_TOOL = oneOf(PEN_TOOLS, "The pen or the highlighter");

/**
 * The presets of both tools, the one chosen for each, and whether pressure counts.
 */
export const PEN_PRESETS = object({
  pen: list(PEN_PRESET, { min: PEN_PRESET_COUNT, max: PEN_PRESET_COUNT }),
  highlighter: list(PEN_PRESET, { min: PEN_PRESET_COUNT, max: PEN_PRESET_COUNT }),
  chosen: object({ pen: PEN_PRESET_SLOT, highlighter: PEN_PRESET_SLOT }),
  pressure: boolean("Whether the pen's thickness follows how hard it is pressed"),
});

/**
 * The pen's presets, typed.
 */
export type PenPresets = InferReadonly<typeof PEN_PRESETS>;

/**
 * The presets of a device that has kept none: the pen thin, medium and thick red, the highlighter
 * in yellow, green and pink; the medium pen and the yellow highlighter chosen, which draw as the
 * pen and the highlighter always did.
 */
export const DEFAULT_PEN_PRESETS: PenPresets = Object.freeze({
  pen: Object.freeze([
    Object.freeze({ color: "auto", width: 2 }),
    Object.freeze({ color: "auto", width: 4 }),
    Object.freeze({ color: "red", width: 8 }),
  ]),
  highlighter: Object.freeze([
    Object.freeze({ color: "yellow", width: 16 }),
    Object.freeze({ color: "light_green", width: 16 }),
    Object.freeze({ color: "light_pink", width: 16 }),
  ]),
  chosen: Object.freeze({ pen: 1, highlighter: 0 }),
  pressure: true,
});

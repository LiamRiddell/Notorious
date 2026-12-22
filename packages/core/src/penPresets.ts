/**
 * @module
 * The pen's presets (#1100, ADR-0295): three for the pen and three for the highlighter, each a
 * color and a thickness, the preset last chosen for each tool, and whether the pen reads
 * pressure. The core keeps them as one setting in the app data folder, on this device alone:
 * never in a vault and never synced. What is read back is checked whole, preset by preset: a
 * value that is not JSON text, a preset whose color is no `auto`, board palette name or
 * `#rrggbb` in lower case, whose thickness is not a whole number from 1 to 24, or a choice past
 * the third reads as that preset's default, so a corrupt value never stops a pen drawing.
 *
 * ```mermaid
 * flowchart LR
 *   SELECT["app.pen.preset.select"] --> WITH["withChosen"]
 *   SET["app.pen.preset.set"] --> PRESET["withPreset: checked, the preset chosen"]
 *   PRESSURE["app.pen.pressure.set"] --> SWITCH["withPressure"]
 *   WITH & PRESET & SWITCH --> KEPT["setting pen.presets: JSON"]
 *   KEPT --> READ["readPenPresets: checked, corrupt reads as the defaults"]
 * ```
 */
import { ArgumentError } from "@notorious/validation/errors";
import { BOARD_COLORS } from "@notorious/model/blocks";
import {
  DEFAULT_PEN_PRESETS,
  PEN_PRESET,
  PEN_PRESET_COUNT,
  PEN_TOOLS,
  type PenPreset,
  type PenPresets,
  type PenTool,
} from "@notorious/protocol";
import { check, checkJson, unknownValue } from "@notorious/validation";

/**
 * The setting the presets are kept under.
 */
export const PEN_PRESETS_SETTING = "pen.presets";

/**
 * The longest kept value read: six presets, the choices and the switch fit well inside it.
 */
const MAX_KEPT_LENGTH = 2_000;

/**
 * Whether `color` is one a line can be drawn in: `auto`, `#rrggbb` in lower case or a palette
 * color's name. The palette's names are listed here, so a name the palette lacks is no color.
 */
export function isPresetColor(color: unknown): color is string {
  if (typeof color !== "string") return false;
  if (color === "auto") return true;
  if (/^#[0-9a-f]{6}$/.test(color)) return true;
  return BOARD_COLORS.some((name) => name === color);
}

/**
 * The tool `name` names, refused for any other word (a prototype word included).
 */
export function penToolOf(name: string): PenTool {
  const tool = PEN_TOOLS.find((known) => known === name);
  if (tool === undefined) {
    throw new ArgumentError({
      message: `tool: ${name.slice(0, 40)} is not the pen or the highlighter`,
      context: { argument: "tool" },
    });
  }
  return tool;
}

/**
 * A preset read from `value`, or null when it is not one.
 */
function presetOf(value: unknown): PenPreset | null {
  const read = check(PEN_PRESET, value);
  if (!read.ok || !isPresetColor(read.value.color)) return null;
  return Object.freeze({ color: read.value.color, width: read.value.width });
}

/**
 * One tool's three presets, each read on its own with its default for one that is bad.
 */
function presetsOf(value: unknown, tool: PenTool): readonly PenPreset[] {
  const items: readonly unknown[] = Array.isArray(value) ? value : [];
  return Object.freeze(
    DEFAULT_PEN_PRESETS[tool].map((fallback, index) => presetOf(items[index]) ?? fallback),
  );
}

/**
 * A chosen place: a whole number from 0 to 2, else the default.
 */
function slotOf(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 &&
      value < PEN_PRESET_COUNT
    ? value
    : fallback;
}

/**
 * A field of a parsed value that is an object, read only as its own property, so a prototype
 * word never reads.
 */
function ownField(value: unknown, name: string): unknown {
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, name)) {
    return undefined;
  }
  return Reflect.get(value, name);
}

/**
 * The presets as kept, read back: each preset, each choice and the switch on its own, the
 * defaults for whatever is bad, and all of them for a value that is not JSON text of at most
 * MAX_KEPT_LENGTH characters.
 */
export function readPenPresets(value: unknown): PenPresets {
  if (typeof value !== "string" || value.length > MAX_KEPT_LENGTH) return DEFAULT_PEN_PRESETS;
  // Text that is not JSON reads as nothing kept.
  const json = checkJson(unknownValue(), value);
  if (!json.ok) return DEFAULT_PEN_PRESETS;
  const parsed = json.value;
  const chosen = ownField(parsed, "chosen");
  const pressure = ownField(parsed, "pressure");
  return Object.freeze({
    pen: presetsOf(ownField(parsed, "pen"), "pen"),
    highlighter: presetsOf(ownField(parsed, "highlighter"), "highlighter"),
    chosen: Object.freeze({
      pen: slotOf(ownField(chosen, "pen"), DEFAULT_PEN_PRESETS.chosen.pen),
      highlighter: slotOf(ownField(chosen, "highlighter"), DEFAULT_PEN_PRESETS.chosen.highlighter),
    }),
    pressure: typeof pressure === "boolean" ? pressure : DEFAULT_PEN_PRESETS.pressure,
  });
}

/**
 * The presets with `tool`'s choice moved to `slot`.
 */
export function withChosen(presets: PenPresets, tool: PenTool, slot: number): PenPresets {
  return Object.freeze({
    ...presets,
    chosen: Object.freeze({ ...presets.chosen, [tool]: slotOf(slot, presets.chosen[tool]) }),
  });
}

/**
 * The presets with `tool`'s preset at `slot` replaced by `preset` and chosen. A preset that is no
 * color of the palette or a slot out of range changes nothing; the caller refuses it first.
 */
export function withPreset(
  presets: PenPresets,
  tool: PenTool,
  slot: number,
  preset: PenPreset,
): PenPresets {
  const next = presetOf(preset);
  if (next === null || slotOf(slot, -1) !== slot) return presets;
  const list = presets[tool].map((kept, index) => index === slot ? next : kept);
  return withChosen(Object.freeze({ ...presets, [tool]: Object.freeze(list) }), tool, slot);
}

/**
 * What `app.pen.preset.set` sets, read from its input (the schema has checked its fields), as a
 * change of the presets; refused with an ArgumentError for a color that is not auto, #rrggbb or a
 * palette color.
 */
export function presetSetOf(input: unknown): (presets: PenPresets) => PenPresets {
  const tool = penToolOf(String(ownField(input, "tool")));
  const slot = Number(ownField(input, "slot"));
  const color = ownField(input, "color");
  if (!isPresetColor(color)) {
    throw new ArgumentError({
      message: "color: not auto, #rrggbb or a palette color",
      context: { argument: "color" },
    });
  }
  const width = Number(ownField(input, "width"));
  return (presets) => withPreset(presets, tool, slot, { color, width });
}

/**
 * The presets with the pressure switch set.
 */
export function withPressure(presets: PenPresets, on: boolean): PenPresets {
  return Object.freeze({ ...presets, pressure: on });
}

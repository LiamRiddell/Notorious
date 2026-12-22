/**
 * @module
 * A stand-in for the core's pen presets (#1100, ADR-0295) in the stories: the three commands
 * (`app.pen.preset.select`, `app.pen.preset.set`, `app.pen.pressure.set`) applied in memory to the
 * presets the harness keeps, with the same limits the core keeps (a slot 0 to 2, a thickness 1 to
 * 24 as a whole number, a color that is auto, a palette name or `#rrggbb`).
 */
import { BOARD_COLORS } from "@notorious/model/blocks";
import { PEN_PRESET_COUNT, type PenPresets } from "@notorious/protocol";

/**
 * Whether `value` is a slot of a tool's presets.
 */
function slotOf(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 &&
    value < PEN_PRESET_COUNT;
}

/**
 * Whether `value` is a color a preset may hold.
 */
function colorOf(value: unknown): value is string {
  return typeof value === "string" &&
    (value === "auto" || /^#[0-9a-f]{6}$/.test(value) ||
      BOARD_COLORS.some((name) => name === value));
}

/**
 * The presets after the command `name` with `input`; the same presets for a command or an input
 * the core would refuse.
 */
export function fakePenCommand(
  presets: PenPresets,
  name: string,
  input: Readonly<Record<string, unknown>>,
): PenPresets {
  const tool = input["tool"] === "pen" || input["tool"] === "highlighter" ? input["tool"] : null;
  const slot = input["slot"];
  const choose = (kept: PenPresets): PenPresets =>
    tool === null || !slotOf(slot) ? kept : { ...kept, chosen: { ...kept.chosen, [tool]: slot } };
  if (name === "app.pen.pressure.set" && typeof input["on"] === "boolean") {
    return { ...presets, pressure: input["on"] };
  }
  if (name === "app.pen.preset.select") return choose(presets);
  const width = input["width"];
  const color = input["color"];
  if (
    name !== "app.pen.preset.set" || tool === null || !slotOf(slot) || !colorOf(color) ||
    typeof width !== "number" || !Number.isInteger(width) || width < 1 || width > 24
  ) return presets;
  const list = presets[tool].map((kept, at) => at === slot ? { color, width } : kept);
  return choose({ ...presets, [tool]: list });
}

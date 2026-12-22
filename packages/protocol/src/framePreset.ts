/**
 * @module
 * A frame's preset, its hidden content and its clipping, as they travel (ADR-0090). A preset
 * names the format a frame was made at: `custom` for any size, paper (`a4`, `letter`), a ratio
 * (`ratio_16_9`, `ratio_4_3`, `ratio_1_1`) or a device (`mobile`, `tablet`, `desktop`). The sizes
 * are the block definitions' to say (`@notorious/model`); the protocol checks only the name. A
 * read answers `custom` for a frame that holds no preset or one this build does not list, which
 * a newer build may write, and the stored name is kept, never rewritten.
 *
 * ```mermaid
 * flowchart LR
 *   EDIT["add, frame"] -->|"FRAME_PRESET"| STORED["preset, contentHidden, clip"]
 *   STORED -->|"readPreset: missing or unknown is custom"| VIEW["A frame as read"]
 * ```
 */
import { oneOf } from "@notorious/validation";

/**
 * Every preset a frame may name, in the order the frame tool's flyout lists them.
 */
export const FRAME_PRESETS = Object.freeze(
  [
    "custom",
    "a4",
    "letter",
    "ratio_16_9",
    "ratio_4_3",
    "ratio_1_1",
    "mobile",
    "tablet",
    "desktop",
  ] as const,
);

/**
 * One frame preset.
 */
export type FramePreset = (typeof FRAME_PRESETS)[number];

/**
 * The presets, for names from outside: a `Set`, so `__proto__` or a look-alike name is no preset.
 */
const PRESET_SET: ReadonlySet<string> = new Set(FRAME_PRESETS);

/**
 * Whether a value names a preset this build lists.
 */
export function isFramePreset(value: unknown): value is FramePreset {
  return typeof value === "string" && PRESET_SET.has(value);
}

/**
 * A preset as an edit gives it: one of the names, written exactly.
 */
export const FRAME_PRESET = oneOf(
  FRAME_PRESETS,
  "The frame's format: custom, a4, letter, ratio_16_9, ratio_4_3, ratio_1_1, mobile, tablet " +
    "or desktop",
);

/**
 * A stored preset as a read answers it: the name, or `custom` for none or one this build does
 * not list.
 */
export function readPreset(value: unknown): FramePreset {
  return isFramePreset(value) ? value : "custom";
}

/**
 * @module
 * the reference whiteboard's Shapes and lines slot (fiveStars 02, parity/rail.md): the line tool's
 * presets join the Shapes slot's flyout as their own section after the outlines, so the rail has
 * one slot where it had two. L still arms the line, R and O still pick a rectangle and an oval, and
 * S picks the shape tool. A preset's choice is kept under the slot with a `line-` prefix, so no
 * outline and no preset share an id, and picking it arms the line tool with the preset's own id.
 * While the line tool is in use the slot shows the line's face.
 */
import type { Tool } from "@notorious/canvas";
import { translate } from "./language.ts";
import type { PageCall, RailSlot, SlotFace } from "./toolSlots.ts";
import type { ToolVariant } from "./blocks/shared/contract.ts";

/**
 * What a line preset's id takes in the merged slot, so it never meets an outline's.
 */
export const LINE_CHOICE_PREFIX = "line-";

/**
 * The line preset a merged slot's choice names, or undefined for an outline or nothing.
 */
export function lineChoice(choice: string | undefined): string | undefined {
  return choice?.startsWith(LINE_CHOICE_PREFIX) === true
    ? choice.slice(LINE_CHOICE_PREFIX.length)
    : undefined;
}

/**
 * The line slot's presets as choices of the merged slot: the prefixed id, the line tool, and the
 * Lines section, read in the language shown.
 */
/**
 * The line presets the reference whiteboard's Shapes and lines flyout lists, with Block arrow, in its first group: Line,
 * Arrow and Elbow arrow. The others (Curved arrow, Divider) are in the library under Lines.
 */
const FLYOUT_LINES: readonly string[] = Object.freeze(["line", "arrow", "elbow"]);

function lineVariants(line: RailSlot): readonly ToolVariant[] {
  return Object.freeze(line.variants.map((preset) =>
    Object.freeze({
      id: `${LINE_CHOICE_PREFIX}${preset.id}`,
      icon: preset.icon,
      ...(preset.key === undefined ? {} : { key: preset.key }),
      get label() {
        return preset.label;
      },
      ...(FLYOUT_LINES.includes(preset.id) ? { cluster: "lines" } : {
        flyout: false as const,
        get category() {
          return translate("slot.lines");
        },
      }),
      tool: "connect" as const,
    })
  ));
}

/**
 * The one Shapes and lines slot from the shape's slot and the line's: the shape's place, both
 * slots' tools and keys, the outlines then the presets, and each face and pick sent to the slot
 * it came from.
 */
export function shapesAndLines(shape: RailSlot, line: RailSlot): RailSlot {
  const lines = lineVariants(line);
  const face = (active: Tool, chosen?: string): SlotFace => {
    const preset = lineChoice(chosen);
    if (active === "connect" || (preset !== undefined && !shape.tools.includes(active))) {
      return line.face(active, preset);
    }
    return shape.face(active, preset === undefined ? chosen : undefined);
  };
  const pick = (variant: string): PageCall | null => {
    const preset = lineChoice(variant);
    if (preset !== undefined) return line.pick?.(preset) ?? null;
    return shape.pick?.(variant) ?? null;
  };
  // The shape slot's words are read from it each time they are asked for, in the language shown.
  return Object.freeze({
    id: shape.id,
    place: shape.place,
    tools: Object.freeze([...shape.tools, ...line.tools]),
    keys: Object.freeze([...shape.keys, ...line.keys]),
    // The lines the flyout lists open it, with Block arrow, then the shapes, and the rest of the
    // lines and the library's choices follow (parity/rail/shapes.md).
    variants: Object.freeze([
      ...lines.filter((each) => each.flyout !== false),
      ...shape.variants,
      ...lines.filter((each) => each.flyout === false),
    ]),
    get library() {
      return shape.library;
    },
    get bulk() {
      return shape.bulk;
    },
    get smart() {
      return shape.smart;
    },
    get presets() {
      return shape.presets;
    },
    ...(shape.kitFlyout === undefined ? {} : { kitFlyout: shape.kitFlyout }),
    holdsLines: true,
    face,
    press: (active: Tool) => active === "connect" ? line.press(active) : shape.press(active),
    pick,
  });
}

/**
 * The slots with `line`, the Line slot, folded into the slot that holds lines (the Shapes slot,
 * which says so), when both are there; otherwise as they were, so a rail without the shapes plugin
 * keeps its Line slot.
 */
export function foldLinesIntoShapes(
  slots: readonly RailSlot[],
  line: RailSlot,
): readonly RailSlot[] {
  const shape = slots.find((slot) => slot.holdsLines === true);
  if (shape === undefined || !slots.includes(line)) return slots;
  const merged = shapesAndLines(shape, line);
  return slots.flatMap((slot) => slot === line ? [] : [slot === shape ? merged : slot]);
}

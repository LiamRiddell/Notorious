/**
 * @module
 * The rail slots as the kit's ToolRail takes them, and each slot's face icon (#1836, ADR-0420). The kit's flyout draws the Shapes tool's outlines and the
 * frame presets as `glyph:` drawings, but a slot's face is a kit ToolbarButton, which draws kit
 * icons only; this turns a `glyph:` name into the kit icon it stands for.
 */
import type { Tool } from "@notorious/canvas";
import type { NuiRailTool } from "@notorious/ui/kit";
import { translate } from "./language.ts";
import type { RailSlot } from "./toolSlots.ts";

/**
 * The kit icon a "glyph:" drawing stands for on the rail's slot face (#1836). The kit draws the
 * Shapes tool's outline drawings ("glyph:rectangle") in its flyout rows, but the slot's face is a
 * ToolbarButton, which draws kit icons only, so a face picked from the flyout drew the dashed
 * unknown square there.
 */
const GLYPH_ICONS: Readonly<Record<string, string>> = Object.freeze({
  rectangle: "rectangle",
  rounded: "square",
  oval: "circle",
  rhombus: "rhombus",
  triangle: "triangle",
  "block-arrow": "block-arrow",
  line: "line",
  arrow: "arrow-up-right",
  elbow: "elbow-arrow",
  divider: "minus",
});

/**
 * The icon a rail slot's face draws: a kit icon as given, a "glyph:" drawing as the kit icon it
 * stands for, a frame preset's drawing as the frame, and any other glyph as the shape tool's.
 */
export function railFaceIcon(icon: string): string {
  if (!icon.startsWith("glyph:")) return icon;
  const glyph = icon.slice("glyph:".length);
  if (Object.hasOwn(GLYPH_ICONS, glyph)) return GLYPH_ICONS[glyph] ?? "square";
  return glyph.startsWith("frame-") ? "frame" : "square";
}

/**
 * The rail's tools as the kit takes them: each slot's id, its face for the tool in use and its
 * last choice (icon, words and key), and whether it opens a flyout.
 */
export function railTools(
  slots: readonly RailSlot[],
  active: Tool,
  chosen: Readonly<Record<string, string>>,
  locked = false,
): NuiRailTool[] {
  return slots.map((slot) => {
    const face = slot.face(active, Object.hasOwn(chosen, slot.id) ? chosen[slot.id] : undefined);
    // A locked tool's slot says so to assistive technology, as its dot does on screen (#175).
    const lockedHere = locked && slot.tools.includes(active);
    return {
      id: slot.id,
      icon: railFaceIcon(face.icon),
      label: lockedHere ? translate("rail.locked", { tool: face.label }) : face.label,
      kbd: face.key ?? "",
      flyout: slot.variants.length > 0,
    };
  });
}

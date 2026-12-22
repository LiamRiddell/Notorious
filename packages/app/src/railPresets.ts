/**
 * @module
 * What choosing a preset of the Pen flyout's strip does (#1100, ADR-0295, ADR-0469). A preset dot
 * chooses that preset for its tool and picks the tool, leaving the flyout open; a second press on
 * it within half a second, or Right on it, opens the editor of its color and thickness in the
 * flyout's place. In the editor every color or thickness chosen replaces that part of the preset
 * at once, the Pressure row flips the pen's pressure, and Done goes back. Each change is the
 * registered command (`app.pen.preset.select`, `app.pen.preset.set`, `app.pen.pressure.set`), so
 * an agent does the same.
 */
import type { PenTool } from "@notorious/model/blocks";
import type { PenPresets } from "@notorious/protocol";
import {
  DONE_ROW,
  DOUBLE_PRESS,
  presetOfId,
  PRESSURE_ROW,
  readEdit,
} from "./blocks/shared/penPresets.ts";

/**
 * Runs a registered command of the core.
 */
export type PenCommand = (name: string, input: Readonly<Record<string, unknown>>) => void;

/**
 * The last press on a preset swatch: which, and when.
 */
export interface LastPress {
  id: string;
  at: number;
}

/**
 * What a press in the flyout may change.
 */
export interface PresetContext {
  readonly presets: PenPresets;
  readonly tool: PenTool;
  /**
   * The preset being edited, or null while the flyout shows the choices.
   */
  readonly editing: number | null;
  readonly command: PenCommand;
  /**
   * Picks the tool for the chosen preset (the pen or the highlighter), as a press on its row.
   */
  readonly pickTool: (tool: PenTool) => void;
  /**
   * Opens the editor of preset `slot`, or the choices again for null.
   */
  readonly edit: (slot: number | null) => void;
  readonly last: LastPress;
  readonly now: number;
}

/**
 * Handles a press on the editor's rows: a color or a thickness replaces that part of the preset,
 * Pressure flips the pen's pressure, Done goes back. True when the id was one of them.
 */
function pressEditor(id: string, editing: number, context: PresetContext): boolean {
  if (id === DONE_ROW) {
    context.edit(null);
    return true;
  }
  if (id === PRESSURE_ROW) {
    context.command("app.pen.pressure.set", { on: !context.presets.pressure });
    return true;
  }
  const change = readEdit(id);
  if (change === null) return false;
  const kept = context.presets[context.tool][editing];
  if (kept === undefined) return true;
  context.command("app.pen.preset.set", {
    tool: context.tool,
    slot: editing,
    color: "color" in change ? change.color : kept.color,
    width: "width" in change ? change.width : kept.width,
  });
  return true;
}

/**
 * Handles a press on a preset, or on a row of the editor while one is open. True when the id was
 * one of theirs and nothing else should read it.
 */
export function pressPreset(id: string, context: PresetContext): boolean {
  if (context.editing !== null) return pressEditor(id, context.editing, context);
  const slot = presetOfId(id);
  if (slot === null) return false;
  // A second press on the swatch just pressed edits it.
  if (context.last.id === id && context.now - context.last.at <= DOUBLE_PRESS) {
    context.last.id = "";
    context.edit(slot);
    return true;
  }
  context.last.id = id;
  context.last.at = context.now;
  context.command("app.pen.preset.select", { tool: context.tool, slot });
  context.pickTool(context.tool);
  return true;
}

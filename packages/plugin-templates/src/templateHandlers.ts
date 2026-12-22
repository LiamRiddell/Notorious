/**
 * @module
 * The templates plugin's view commands as the page runs them (#223, #228, ADR-0380): Save style
 * as preset and Apply preset through the style panel's own steps (`PluginPort.savePreset`,
 * `applyPreset`), each only with something selected; Save as template, Templates and placing one
 * through the board's part.
 *
 * ```mermaid
 * flowchart LR
 *   PRESETS["app.selection.*_style_preset"] -->|"PluginPort"| STYLE["The style panel's steps"]
 *   TEMPLATES["app.save_template.open, app.templates.open, app.template.place"] -->|"part"| PART["TemplatesBoardPart"]
 * ```
 */
import { PageCommandError, type PluginHandler, type PluginPort } from "@notorious/app/plugin";
import {
  PRESET_INPUT,
  SAVE_TEMPLATE_OPEN_INPUT,
  TEMPLATE_PLACE_INPUT,
} from "./templateCommands.ts";
import { TemplatesBoardPart } from "./templatesBoardPart.ts";

/**
 * Whether anything is selected, a block or a connector, which the preset commands need.
 */
function someSelected(_: unknown, port: PluginPort): boolean {
  return port.selection.length > 0 || port.connectorSelection.length > 0;
}

/**
 * The board's templates part, or a refusal naming the command when the board has none.
 */
function partOf(port: PluginPort, command: string): TemplatesBoardPart {
  const part = port.part("templates");
  if (!(part instanceof TemplatesBoardPart)) {
    throw new PageCommandError(`${command}: this board has no templates`);
  }
  return part;
}

/**
 * The handlers, by command.
 */
export const TEMPLATE_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.selection.save_style_preset": {
    run: (_: unknown, port: PluginPort) => void port.savePreset(),
    available: someSelected,
  },
  "app.selection.apply_style_preset": {
    run: (input: unknown, port: PluginPort) =>
      void port.applyPreset(PRESET_INPUT.read(input, "input").id),
    available: someSelected,
  },
  "app.save_template.open": {
    run: (input: unknown, port: PluginPort) =>
      partOf(port, "app.save_template.open").save(
        SAVE_TEMPLATE_OPEN_INPUT.read(input, "input").blocks ?? null,
      ),
  },
  "app.templates.open": {
    run: (_: unknown, port: PluginPort) => partOf(port, "app.templates.open").openList(),
  },
  "app.template.place": {
    run: (input: unknown, port: PluginPort) => {
      const placed = TEMPLATE_PLACE_INPUT.read(input, "input");
      void partOf(port, "app.template.place").place(placed.template, placed.at);
    },
  },
});

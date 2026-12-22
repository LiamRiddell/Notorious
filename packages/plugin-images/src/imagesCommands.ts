/**
 * @module
 * The images plugin's commands as every process's command registry takes them (ADR-0364,
 * ADR-0388): its edits, planned wherever a board is planned. Data only, so the core, its MCP
 * gateway and the board worker load no React and no page code. `vault.image.store`, which keeps a
 * picture in the vault, and the `app.image.*` view commands, which open the board's own Open
 * dialog, crop mode and alt text field, are the core's: the switch refuses each while it is off.
 */
import type { CommandPlugin } from "@notorious/commands";
import { IMAGE_EDITS } from "./imageEdits.ts";

/**
 * What the images plugin hands the command registry of every process.
 */
export const IMAGES_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "images",
  commands: IMAGE_EDITS,
});

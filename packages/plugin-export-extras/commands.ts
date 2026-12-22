/**
 * @module
 * @notorious/plugin-export-extras/commands: the export extras plugin's commands, data only, for
 * the processes that keep a command registry and draw nothing: the core and its MCP gateway. The
 * page takes them with the rest of the plugin from the main entry. See README.md (ADR-0364).
 */
export {
  COPY_IMAGE_INPUT,
  COPY_IMAGE_VIEW,
  EXPORT_EXTRAS_COMMANDS,
  RENDER_EXTRAS,
} from "./src/exportCommands.ts";

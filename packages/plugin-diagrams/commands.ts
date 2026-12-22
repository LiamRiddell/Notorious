/**
 * @module
 * @notorious/plugin-diagrams/commands: the diagrams plugin's commands, data only, for the processes
 * that keep a command registry and draw nothing: the core, its MCP gateway and the board worker.
 * The page takes them with the rest of the plugin from the main entry. See README.md (ADR-0364,
 * ADR-0391).
 */
export {
  CHECK_DIAGRAM,
  COPY_SOURCE,
  DIAGRAMS_COMMANDS,
  EXPORT_DIAGRAM,
} from "./src/diagramsCommands.ts";

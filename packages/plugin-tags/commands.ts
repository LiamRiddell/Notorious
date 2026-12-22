/**
 * @module
 * @notorious/plugin-tags/commands: the tags plugin's commands, data only, for the processes that
 * keep a command registry and draw nothing: the core, its MCP gateway and the board worker, which
 * plans their edits. The page takes them with the rest of the plugin from the main entry. See
 * README.md (ADR-0364).
 */
export { TAG_COMMANDS, TAG_HIGHLIGHT_INPUT, TAGS_COMMANDS } from "./src/tagCommands.ts";
export {
  DEFAULT_TAG_COLOR,
  newTag,
  planBlockTag,
  planBlockUntag,
  planTagRecolor,
  planTagRemove,
  planTagRename,
} from "./src/tagPlans.ts";

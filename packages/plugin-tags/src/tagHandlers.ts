/**
 * @module
 * How `app.view.highlight_tags` runs on the board's screen (#987, ADR-0236): it reaches the open
 * board's tags part through the board's port (`BoardPort.part`, ADR-0364) and picks the tags its
 * input names; an empty list ends the highlight. A board with no tags part (a page composed
 * without the tags plugin's part) refuses it by name.
 */
import { PageCommandError, type PluginHandler, type PluginPort } from "@notorious/app/plugin";
import { TAG_HIGHLIGHT_INPUT } from "./tagCommands.ts";
import { TagHighlightPart } from "./tagHighlightPart.ts";

/**
 * `app.view.highlight_tags`: highlights the stickies carrying any of the tags named.
 */
function highlightTags(input: unknown, port: PluginPort): void {
  const { tags } = TAG_HIGHLIGHT_INPUT.read(input, "input");
  const part = port.part("tags");
  if (!(part instanceof TagHighlightPart)) {
    throw new PageCommandError("app.view.highlight_tags: this board has no tags");
  }
  part.pick(tags);
}

/**
 * The tags plugin's view command handlers, by name.
 */
export const TAG_HANDLERS: Readonly<Record<string, PluginHandler>> = Object.freeze({
  "app.view.highlight_tags": { run: highlightTags },
});

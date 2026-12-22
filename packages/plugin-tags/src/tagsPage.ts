/**
 * @module
 * Everything the tags plugin hands the page (ADR-0364): its commands, the handler of its view
 * command, the part each open board keeps (the person's highlight), the pill drawn over the board,
 * the main menu's Highlight tags and the popover a sticky's Tags row opens.
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { TAGS_COMMANDS } from "./tagCommands.ts";
import { TAG_HANDLERS } from "./tagHandlers.ts";
import { tagHighlightPart } from "./tagHighlightPart.ts";
import { HIGHLIGHT_MENU } from "./tagHighlightMenu.ts";
import { TagHighlightPill } from "./tagHighlightPill.tsx";
import { TagsPanel } from "./tagsPanel.tsx";
import { TAGS_WORDS_PART } from "./tagsWords.ts";

/**
 * The tags plugin's page parts.
 */
export const TAGS_PAGE: PagePlugin = Object.freeze({
  plugin: "tags",
  commands: TAGS_COMMANDS,
  handlers: TAG_HANDLERS,
  boardPart: tagHighlightPart,
  boardViews: Object.freeze([TagHighlightPill]),
  mainMenuView: Object.freeze([HIGHLIGHT_MENU]),
  toolbarPanels: Object.freeze({ tags: TagsPanel }),
  words: TAGS_WORDS_PART,
});

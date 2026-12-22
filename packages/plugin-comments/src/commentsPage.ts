/**
 * @module
 * Everything the comments plugin hands the page (ADR-0364): its commands, the handlers of its view
 * commands, the part each open board keeps (the board's threads on screen), the pins on the
 * board's surface, the Comments panel docked at the right and the Comments button beside the
 * people on the board.
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { CommentPins, CommentsDock, CommentsPresence } from "./commentBoardViews.tsx";
import { COMMENTS_COMMANDS } from "./commentCommands.ts";
import { COMMENT_HANDLERS } from "./commentHandlers.ts";
import { commentsBoardPart } from "./commentsBoardPart.ts";
import { COMMENTS_WORDS_PART } from "./commentsWords.ts";

/**
 * The comments plugin's page parts.
 */
export const COMMENTS_PAGE: PagePlugin = Object.freeze({
  plugin: "comments",
  commands: COMMENTS_COMMANDS,
  handlers: COMMENT_HANDLERS,
  boardPart: commentsBoardPart,
  boardLayers: Object.freeze([CommentPins]),
  boardPanels: Object.freeze([CommentsDock]),
  presenceTrailing: Object.freeze([CommentsPresence]),
  words: COMMENTS_WORDS_PART,
});

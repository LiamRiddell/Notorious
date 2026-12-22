/**
 * @module
 * Everything the stickies plugin hands the page (#1544, ADR-0364 and its addendum, ADR-0384): its
 * commands, the handler of Bulk mode's `app.sticky.bulk`, the sticky block kind, as its drawing for
 * the canvas and its view for the app, and its model part. A sticky is placed by `board.block.add`
 * and many at once by `board.clipboard.paste`, which the shared packages own; the registry refuses
 * to make a sticky while the plugin is off, and a stored one is its read-only placeholder.
 */
import type { BlockKindPart, PagePlugin } from "@notorious/app/plugin";
import { STICKIES_COMMANDS } from "./stickyCommands.ts";
import { joinStickyAuthorWords, STICKY_DRAWING } from "./stickyDrawing.ts";
import { STICKY_HANDLERS } from "./stickyHandlers.ts";
import { STICKIES_MODEL } from "./stickiesModel.ts";
import { STICKY_VIEW } from "./stickyView.ts";
import { STICKY_AUTHOR_WORDS, STICKY_WORDS } from "./stickyWords.ts";

// The canvas prints an author in the catalog's words, as the card does (#1891).
joinStickyAuthorWords(STICKY_AUTHOR_WORDS);

/**
 * The sticky kind as the page takes it.
 */
export const STICKY_KIND: BlockKindPart<"sticky"> = Object.freeze({
  kind: "sticky",
  drawing: STICKY_DRAWING,
  view: STICKY_VIEW,
});

/**
 * The stickies plugin's page parts.
 */
export const STICKIES_PAGE: PagePlugin = Object.freeze({
  plugin: "stickies",
  commands: STICKIES_COMMANDS,
  handlers: STICKY_HANDLERS,
  blockKinds: Object.freeze([STICKY_KIND]),
  model: STICKIES_MODEL,
  words: STICKY_WORDS,
});

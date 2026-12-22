/**
 * @module
 * Everything the presence plugin hands the page (ADR-0364, ADR-0373): its commands, their
 * handlers, the part each open board keeps, the frames, pills, chat box, emoji layer and picker
 * drawn over the board, and its rows in the people bar's menus.
 */
import type { PagePlugin } from "@notorious/app/plugin";
import { ChatBox } from "./chatBox.tsx";
import { EmojiPicker, FloatingEmojiLayer } from "./floatingEmojiLayer.tsx";
import { BringFrame, BringNoticeBar, FollowAgainPill, FollowFrame } from "./followFrame.tsx";
import { presenceBoardPart } from "./presenceBoardPart.ts";
import { PRESENCE_COMMANDS } from "./presenceCommands.ts";
import { PRESENCE_HANDLERS } from "./presenceHandlers.ts";
import { PRESENCE_PEOPLE } from "./presencePeople.ts";
import { PRESENCE_WORDS_PART } from "./presenceWords.ts";

/**
 * The presence plugin's page parts, its views in the order the board drew them.
 */
export const PRESENCE_PAGE: PagePlugin = Object.freeze({
  plugin: "presence",
  commands: PRESENCE_COMMANDS,
  handlers: PRESENCE_HANDLERS,
  boardPart: presenceBoardPart,
  boardViews: Object.freeze([
    FollowFrame,
    BringFrame,
    ChatBox,
    BringNoticeBar,
    FollowAgainPill,
    FloatingEmojiLayer,
    EmojiPicker,
  ]),
  peopleMenu: Object.freeze([PRESENCE_PEOPLE]),
  words: PRESENCE_WORDS_PART,
});

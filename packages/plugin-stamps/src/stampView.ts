/**
 * @module
 * The stamp's view (#1310, ADR-0330): a small round mark placed anywhere on the board, over a card
 * or on the empty board. Its add tool is the rail's Stamp slot (K), after Comment as the reference
 * whiteboard places it, whose flyout picks the stamp; each click places one, by `board.block.add`
 * with the stamp in its style, and the tool stays in use so the next click places another, until
 * Escape or another tool goes back. It has no text, so a double click and Enter do nothing. Its
 * toolbar is its Stamp menu, its alignment, Group, and Lock, or Unlock alone on a stamp locked in
 * place. Select similar's row names the stamp the selection is. The stamps plugin hands it to the
 * page with the stamp's drawing (`stampsPage.ts`, ADR-0364 addendum).
 */
import { STAMP } from "./stampDefinition.ts";
import {
  type AddTool,
  ALIGN_SECTION,
  type BlockKindView,
  GROUP_SECTION,
  LOCK_SECTION,
  plainInstance,
  UNLOCK_SECTION,
} from "@notorious/app/plugin";
import { translate, worded } from "./stampsWords.ts";
import { StampCard } from "./stampCard.tsx";
import { stampSimilarWords } from "./stampSimilar.ts";
import { STAMP_SECTION } from "./stampToolbar.ts";
import { STAMP_CHOICES, stampStyleFor } from "./stampToolChoices.ts";

/**
 * Where the Stamp slot sits on the rail: after the reference whiteboard's core tools and the note
 * (8), as fiveStars 02 orders them.
 */
export const STAMP_RAIL_PLACE = 10;

/**
 * The stamp's toolbar: its Stamp menu, its alignment, Group, then Lock, or Unlock alone on a stamp
 * locked in place (#136), as every kind's.
 */
const STAMP_TOOLBAR = Object.freeze([
  STAMP_SECTION,
  ALIGN_SECTION,
  GROUP_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The stamp's view.
 */
export const STAMP_VIEW: BlockKindView<"stamp"> = Object.freeze({
  kind: "stamp",
  definition: STAMP,
  tool: worded<AddTool>("stamp.name", {
    get description() {
      return translate("stamp.toolDescription");
    },
    group: "media",
    key: "K",
    railPlace: STAMP_RAIL_PLACE,
    icon: "sticker",
    variants: STAMP_CHOICES,
    addStyle: stampStyleFor,
  }),
  card: Object.freeze({ Body: StampCard, offsetTop: 0, measuresHeight: false }),
  editing: null,
  opens: null,
  makes: Object.freeze([]),
  toolbar: STAMP_TOOLBAR,
  similarWords: stampSimilarWords,
  mount: () => plainInstance([], STAMP_TOOLBAR),
});

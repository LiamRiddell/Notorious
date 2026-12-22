/**
 * @module
 * The stickies plugin composed into a test process of the app (#1544, ADR-0384): its model part,
 * drawing, view, commands and Bulk mode's handler, joined once by `composePage` as the app's
 * composition joins them, so an app test that shows, edits or pastes a sticky as its example card
 * sees what the app shows. Tests import it first as `#sticky-page`, only from a `tests/` folder.
 * It sits in a folder of its own whose `deno.json` takes the app's compiler options, since it
 * reaches the page's code, which the app's options check. The sticky's card, editor fields, fit,
 * tool choices, view and tone are handed on for the app's tests that draw or read them.
 */
import "./pluginWords.ts";
import { composePage } from "@notorious/app/page";
import { STICKIES_PAGE } from "@notorious/plugin-stickies";

composePage([STICKIES_PAGE]);

export { STICKY, STICKY_CANVAS_COLOR, STICKY_TEXT } from "@notorious/plugin-stickies/model";
export { stickyTone, StickyToneContext } from "@notorious/plugin-stickies";
export {
  STICKY_INSET,
  STICKY_PADDING,
  STICKY_TAG_ROW,
  stickyFit,
} from "../../packages/plugin-stickies/src/stickyDrawing.ts";
export {
  STICKY_TEXT_FOLLOWS_CARD,
  StickyCard,
} from "../../packages/plugin-stickies/src/stickyCard.tsx";
export { stickyFieldBehaviors } from "../../packages/plugin-stickies/src/stickyEditor.tsx";
export {
  fittedSticky,
  stickyBoxStyle,
  stickyTextStyle,
} from "../../packages/plugin-stickies/src/stickyFittedText.ts";
export {
  STICKY_CHOICES,
  stickyChoiceOf,
  stickyFlyout,
  stickyFlyoutValue,
  stickyPastedOf,
  stickySizeFor,
  stickyStyleFor,
  stickyTakes,
} from "../../packages/plugin-stickies/src/stickyToolChoices.ts";
export { STICKY_VIEW } from "../../packages/plugin-stickies/src/stickyView.ts";

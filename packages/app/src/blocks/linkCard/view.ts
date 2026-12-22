/**
 * @module
 * The link card's view (#181, ADR-0120): a card that stands for a web page or an email address. It
 * has no add tool of its own, since a card needs its address: a lone address pasted onto the board
 * makes one, and an agent adds one with `board.block.add`. It has no text to edit where it sits, so
 * a double click and Enter zoom the view to fit it, as the reference whiteboard's do; its address
 * opens from the open button inside it and from Open link, through `app.link.follow`, which asks
 * before a site's first visit. A card shown as a YouTube, Vimeo or Loom embed (#182, ADR-0259)
 * plays in place instead on a double click, through `app.embed.activate`, and Play does the same;
 * Open link still opens the page. Its toolbar is Open link, Play, View as (Card or Embed, ADR-0270,
 * which runs `board.link.convert`), its fill, Link to, which changes its address, and Lock, or
 * Unlock alone on a card locked in place.
 */
import {
  LINK_CARD,
  LINK_VIEWS,
  linkCardEmbed,
  linkCardSite,
  linkCardView,
  type LinkView,
} from "@notorious/model/blocks";
import type {
  BlockKindView,
  CommandCallOf,
  ControlChoice,
  ControlEnabled,
  ControlState,
  EditRequest,
  Point,
  SceneBlock,
  SelectionView,
  ToolbarControl,
  ToolbarSection,
} from "../shared/contract.ts";
import { plainInstance } from "../shared/plainInstance.ts";
import { oneBlock } from "../shared/oneBlock.ts";
import { type MessageId, translate, worded } from "../shared/worded.ts";
import {
  ALIGN_SECTION,
  LINK_SECTION,
  LOCK_SECTION,
  SECTION_ORDER,
  UNLOCK_SECTION,
} from "../shared/sections.ts";
import { styleSections } from "../shared/styleSections.ts";
import { zoomToCard } from "../shared/zoomToCard.ts";
import { LinkCardBody } from "./card.tsx";
import { lazyEditing } from "../shared/lazyEditor.tsx";

/**
 * What Open link and the card's open button run: playing a YouTube, Vimeo or Loom video in place
 * (#182), and opening any other address.
 */
export function followCall(block: SceneBlock): CommandCallOf {
  const command = linkCardEmbed(block) === undefined ? "app.link.follow" : "app.embed.activate";
  return { command, input: { block: block.id } };
}

/**
 * What a double click on a link card, or Enter with it selected alone, runs: a card shown as an
 * embed plays its video in place, as the reference whiteboard's embed does; any other card zooms
 * the view to fit it, as the reference whiteboard's link card does (fiveStars parity/linkCard.md),
 * never opening the page.
 */
export function activateCall(block: SceneBlock): CommandCallOf {
  return linkCardView(block) === "embed"
    ? { command: "app.embed.activate", input: { block: block.id } }
    : zoomToCard();
}

/**
 * Whether Play can run: on one card that is a listed provider's video, or why not.
 */
function oneVideoEnabled(selection: SelectionView): ControlEnabled {
  const [only, second] = selection.blocks;
  return only !== undefined && second === undefined && linkCardEmbed(only) !== undefined
    ? true
    : { reason: translate("link.pickVideo") };
}

/**
 * Play: plays the one selected video link in place, as a double click on an embed does. Nothing loads
 * from the video site before it.
 */
export const PLAY_SECTION: ToolbarSection = Object.freeze({
  id: "play-video",
  order: SECTION_ORDER.link,
  priority: 49,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("link.play", {
      id: "play-video",
      kind: "button",
      icon: "play",
      shortcut: "Enter",
      action: Object.freeze({ command: "app.embed.activate", inputs: oneBlock }),
      state: () => undefined,
      enabled: oneVideoEnabled,
    }),
  ]),
});

/**
 * Whether Open link can run: on one card, or why not.
 */
function oneCardEnabled(selection: SelectionView): ControlEnabled {
  return selection.blocks.length === 1 ? true : { reason: translate("link.pickOne") };
}

/**
 * Open link: opens the one selected card's address, the only way the address opens (a double click and Enter
 * zoom to the card, ADR-0499).
 */
export const OPEN_LINK_SECTION: ToolbarSection = Object.freeze({
  id: "open-link",
  order: SECTION_ORDER.link,
  priority: 50,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("link.open", {
      id: "open-link",
      kind: "button",
      icon: "arrow-up-right",
      shortcut: "Enter",
      action: Object.freeze({ command: "app.link.follow", inputs: oneBlock }),
      state: () => undefined,
      enabled: oneCardEnabled,
    }),
  ]),
});

/**
 * Each view's words and glyph.
 */
const VIEW_LOOKS: Readonly<Record<LinkView, { label: MessageId; icon: string }>> = Object.freeze({
  card: Object.freeze({ label: "link.card", icon: "link" }),
  embed: Object.freeze({ label: "link.embed", icon: "video" }),
});

/**
 * The view every selected card is shown in, or `mixed` when they differ.
 */
export function viewState(selection: SelectionView): ControlState {
  let found: LinkView | undefined;
  for (const block of selection.blocks) {
    const view = linkCardView(block);
    if (found !== undefined && found !== view) return "mixed";
    found = view;
  }
  return found;
}

/**
 * The one input showing every selected card in `view`, or none for no card.
 */
function viewInputs(view: LinkView): (selection: SelectionView) => readonly unknown[] {
  return (selection) => {
    const ids = selection.blocks.map((block) => block.id);
    return ids.length === 0 ? [] : [{ ids, view }];
  };
}

/**
 * Whether Embed can run: every selected card's address is a listed provider's video.
 */
function embedEnabled(selection: SelectionView): ControlEnabled {
  return selection.blocks.every((block) => linkCardEmbed(block) !== undefined)
    ? true
    : { reason: translate("link.embedOnly") };
}

/**
 * Each view as a choice of the View as menu.
 */
export const VIEW_CHOICES: readonly ControlChoice[] = Object.freeze(
  LINK_VIEWS.map((view): ControlChoice =>
    worded<ControlChoice>(VIEW_LOOKS[view].label, {
      id: view,
      icon: VIEW_LOOKS[view].icon,
      command: "board.link.convert",
      inputs: viewInputs(view),
      ...(view === "embed" ? { enabled: embedEnabled } : {}),
    })
  ),
);

/**
 * View as: a menu naming the view the selection has, whose choices run `board.link.convert` on
 * every selected card as one change. Embed is offered for a listed video's card only.
 */
export const VIEW_SECTION: ToolbarSection = Object.freeze({
  id: "link-view",
  order: SECTION_ORDER.link,
  priority: 48,
  mode: "block",
  controls: Object.freeze([
    worded<ToolbarControl>("link.viewAs", {
      id: "link-view",
      kind: "menu",
      icon: "video",
      action: Object.freeze({ choices: VIEW_CHOICES, shows: "chosen" }),
      state: viewState,
      enabled: () => true,
    }),
  ]),
});

/**
 * The link card's toolbar: Open link, its fill from its style declaration, its alignment, Link to,
 * and Lock, or Unlock alone on a card locked in place (#136), as every kind's.
 */
const LINK_CARD_TOOLBAR = Object.freeze([
  OPEN_LINK_SECTION,
  PLAY_SECTION,
  VIEW_SECTION,
  ...styleSections(LINK_CARD.style),
  ALIGN_SECTION,
  LINK_SECTION,
  LOCK_SECTION,
  UNLOCK_SECTION,
]);

/**
 * The link card's editor, loaded on the first rename or when the board is idle (#95, ADR-0122), its
 * read-only card shown until then.
 */
const EDITOR = lazyEditing(
  "linkCard",
  () => import("./titleEditor.tsx").then((module) => module.LinkCardTitleEditor),
  LinkCardBody,
);

/**
 * The link card's name, all of it selected.
 */
const NAME_SELECTED: EditRequest = Object.freeze({ field: "title", entry: "select-all" });

/**
 * What a screen reader hears as a link card's name (#1888): its title, else "Untitled link".
 */
export function linkCardAccessibleName(block: SceneBlock): string {
  const title = block.title.replace(/\s+/g, " ").trim();
  return title === "" ? translate("link.untitled") : title;
}

/**
 * What a screen reader hears after a link card's name (#1888): the site it is on, so the mirror
 * reads "link card, Trip itinerary, example.com"; empty for an address with no site.
 */
export function linkCardAccessibleSummary(block: SceneBlock): string {
  return linkCardSite(block.href);
}

/**
 * The link card's view.
 */
export const LINK_CARD_VIEW: BlockKindView<"linkCard"> = Object.freeze({
  kind: "linkCard",
  definition: LINK_CARD,
  tool: null,
  // Drawn at the size it is stored at (fiveStars parity/linkCard.md): a card saved before keeps its
  // place on the board, and its text fits inside it. Its header, drawn by the board's shared block
  // header, is its toolbar, so it shows no floating one when selected alone.
  card: Object.freeze({
    Body: LinkCardBody,
    offsetTop: 0,
    measuresHeight: false,
    headerIsToolbar: true,
  }),
  // Its name renames in place on the header, from F2 and a double press on the header's name; a
  // double click on the card and Enter zoom to it, as the reference whiteboard's do (link-card.md
  // criterion 2).
  editing: Object.freeze({
    Editor: EDITOR.Editor,
    preload: EDITOR.preload,
    fields: Object.freeze(["title"] as const),
    onEnter: NAME_SELECTED,
    onPointer: (at: Point): EditRequest => ({ field: "title", entry: "pointer", caret: at }),
    textSize: () => null,
  }),
  opens: activateCall,
  makes: [],
  toolbar: LINK_CARD_TOOLBAR,
  // The most its bar is wide (#1794): the reference whiteboard's card bar is 465; 10% more is 511.
  toolbarWidth: 511,
  accessibleName: linkCardAccessibleName,
  accessibleSummary: linkCardAccessibleSummary,
  mount: () => plainInstance([], LINK_CARD_TOOLBAR),
});

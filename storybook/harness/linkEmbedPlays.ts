/// <reference lib="dom" />
/**
 * @module
 * Play steps for a link card shown as an embed on the small board (#182, ADR-0270), in both
 * themes:
 * - Pasting a lone video address makes a 16:9 embed only while Link previews is on; with it off,
 *   or for any other address, it is the plain card as before.
 * - View as, on the card's bar, shows a video as an embed or a card in one change and one Ctrl Z,
 *   and offers Embed only for a YouTube, Vimeo or Loom address.
 * - A press on the play glyph drawn on an embed plays it; a press on the rest of the card only
 *   selects it.
 * - Resizing an embed by a corner keeps it 16:9.
 */
import {
  blockDefinition,
  embedCardHeight,
  LINK_CARD_SIZE,
  newLinkCardSize,
} from "@notorious/model/blocks";
import {
  expectDefined,
  expectEqual,
  expectNear,
  expectSameList,
  expectTrue,
} from "./assertions.ts";
import { revealEmptyBoard, settledHarness } from "./boardPlays.ts";
import { waitUntil } from "./editSteps.ts";
import {
  animationFrames,
  clickOnCanvas,
  dragOnCanvas,
  hoverOnCanvas,
  pressKey,
} from "./gestures.ts";
import { pasteText } from "./linkCardPlays.ts";
import { HARNESS_LINK_PREVIEWS } from "./boardKinds/harnessMenusAndLinks.tsx";
import type { HarnessState } from "./harnessState.ts";
import { runsSince } from "./toolbarPlays.ts";
import { pressHeaderAction } from "./linkHeaderPlays.ts";
import { useBoardStore } from "../../packages/app/src/store/boardStore.ts";
import { expectAddedInView } from "./placementChecks.ts";

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

/**
 * The link cards on the board.
 */
function linkCards(state: HarnessState): string[] {
  return state.blocks()
    .filter((block) => blockDefinition(block.kind)?.fields.linkCard === true)
    .map((block) => block.id);
}

/**
 * Pastes `text` on an empty place of the board and waits for the one card it makes.
 */
async function pasteCard(state: HarnessState, text: string): Promise<string> {
  const before = linkCards(state).length;
  const screen = expectDefined(
    state.emptyPoint() ?? await revealEmptyBoard(state),
    "room",
  );
  await hoverOnCanvas(state.canvas, screen);
  expectTrue(await pasteText(state, text), "the board took the paste");
  await waitUntil(
    () => linkCards(state).length === before + 1,
    "a link card pasted",
  );
  const id = expectDefined(linkCards(state).at(-1), "the card");
  await waitUntil(
    () => document.querySelector("[data-link-card]") !== null,
    "the card drawn",
  );
  expectAddedInView(state, id, "the pasted card");
  return id;
}

/**
 * Runs `play` with Link previews on, and puts it back off after.
 */
async function withPreviews(play: () => Promise<void>): Promise<void> {
  HARNESS_LINK_PREVIEWS.on = true;
  try {
    await play();
  } finally {
    HARNESS_LINK_PREVIEWS.on = false;
  }
}

/**
 * With Link previews on, a lone video address pasted is a 16:9 embed; with it off, or for a page,
 * it is the plain card.
 */
export async function pasteIsAnEmbedWhenPreviewsAreOn(): Promise<void> {
  const state = await settledHarness();
  // With previews on, a video address (padded with spaces, as a paste may be) becomes an embed.
  await withPreviews(async () => {
    const id = await pasteCard(state, `  ${VIDEO}  `);
    const card = state.block(id);
    expectSameList([card?.w, card?.h, card?.style.linkView], [
      LINK_CARD_SIZE.w,
      embedCardHeight(LINK_CARD_SIZE.w),
      "embed",
    ], "an embed");
    expectEqual(card?.href, VIDEO, "its address kept");
    await waitUntil(
      () =>
        document.querySelector('[data-link-view="embed"] [data-play-glyph]') !==
          null,
      "the embed drawn with its glyph",
    );
    const page = await pasteCard(state, "https://example.com/plan");
    expectSameList(
      [state.block(page)?.h, state.block(page)?.style.linkView],
      [LINK_CARD_SIZE.h, undefined],
      "a page is a plain card",
    );
  });
  const plain = await pasteCard(state, "https://vimeo.com/76979871");
  expectSameList(
    [state.block(plain)?.h, state.block(plain)?.style.linkView],
    [newLinkCardSize("https://vimeo.com/76979871").h, undefined],
    "with Link previews off, a video is a plain card, tall enough for its picture",
  );
}

/**
 * View as on the card's header: Embed for a video in one change and one Ctrl Z, back to the card
 * with the next, and no View as on a page, which cannot be an embed.
 */
export async function viewAsFromTheBar(): Promise<void> {
  const state = await settledHarness();
  const id = await pasteCard(state, VIDEO);
  state.select([id]);
  const from = state.log().length;
  await pressHeaderAction(id, "view");
  await waitUntil(() => state.block(id)?.style.linkView === "embed", "an embed");
  expectSameList(runsSince(state, from), ["board.link.convert"], "one change");
  expectSameList(
    [state.block(id)?.w, state.block(id)?.h],
    [LINK_CARD_SIZE.w, embedCardHeight(LINK_CARD_SIZE.w)],
    "16:9",
  );
  await waitUntil(
    () => document.querySelector('[data-link-view="embed"]') !== null,
    "drawn as an embed",
  );
  // One Ctrl Z brings the card back.
  await pressKey("z", { ctrlKey: true });
  await waitUntil(() => state.block(id)?.style.linkView === undefined, "the card back");
  expectEqual(state.block(id)?.h, newLinkCardSize(VIDEO).h, "at the plain height");
  // A page cannot be an embed, so its header offers no View as.
  const page = await pasteCard(state, "https://example.com/plan");
  state.select([page]);
  await waitUntil(
    () => document.querySelector(`[data-header-actions="${CSS.escape(page)}"]`) !== null,
    "the page's header",
  );
  expectEqual(
    document.querySelector(
      `[data-header-actions="${CSS.escape(page)}"] [data-header-action="view"]`,
    ),
    null,
    "no View as on a page",
  );
}

/**
 * A press on the play glyph plays the embed; one on the rest of the card only selects it.
 */
export async function glyphPlaysTheEmbed(): Promise<void> {
  const state = await settledHarness();
  await withPreviews(async () => {
    const id = await pasteCard(state, VIDEO);
    await waitUntil(
      () => document.querySelector('[data-link-view="embed"]') !== null,
      "the embed drawn",
    );
    state.select([]);
    await animationFrames(2);
    const bounds = expectDefined(state.blockBounds(id), "the card on screen");
    // Near the corner: it selects and plays nothing.
    await clickOnCanvas(state.canvas, { x: bounds.x + 12, y: bounds.y + 12 });
    expectSameList(
      state.selection(),
      [id],
      "a press on the picture selects the card",
    );
    expectEqual(useBoardStore.getState().playing, null, "and plays nothing");
    // On the glyph: it plays.
    await clickOnCanvas(state.canvas, {
      x: bounds.x + bounds.w / 2,
      y: bounds.y + bounds.h / 2,
    });
    await waitUntil(
      () => useBoardStore.getState().playing === id,
      "the embed playing",
    );
  });
  useBoardStore.getState().setPlaying(null);
}

/**
 * Resizing an embed by its bottom right corner keeps it 16:9 whatever the pointer does.
 */
export async function resizeKeepsSixteenByNine(): Promise<void> {
  const state = await settledHarness();
  await withPreviews(async () => {
    const id = await pasteCard(state, VIDEO);
    state.select([id]);
    await animationFrames(3);
    const bounds = expectDefined(state.blockBounds(id), "the card on screen");
    const corner = { x: bounds.x + bounds.w, y: bounds.y + bounds.h };
    await dragOnCanvas(state.canvas, corner, {
      x: corner.x + 90,
      y: corner.y + 6,
    });
    await waitUntil(() => (state.block(id)?.w ?? 0) > LINK_CARD_SIZE.w, "the card widened");
    const card = expectDefined(state.block(id), "the card");
    expectNear(
      card.h / card.w,
      9 / 16,
      0.01,
      `16:9, not ${card.w} by ${card.h}`,
    );
    // And shrunk by the same corner, short of the smallest.
    // The card layer measures the card at its new size before its corner is where the box says.
    await waitUntil(
      () => Math.abs((state.blockBounds(id)?.h ?? 0) - card.h) < 1,
      "the card drawn at its new height",
    );
    const after = expectDefined(state.blockBounds(id), "the card on screen");
    await dragOnCanvas(
      state.canvas,
      { x: after.x + after.w, y: after.y + after.h },
      { x: after.x + 60, y: after.y + 30 },
    );
    const smaller = expectDefined(state.block(id), "the card");
    expectTrue(
      smaller.w >= 160,
      `no narrower than the smallest card, not ${smaller.w}`,
    );
    expectNear(
      smaller.h / smaller.w,
      9 / 16,
      0.01,
      `16:9, not ${smaller.w} by ${smaller.h}`,
    );
  });
}

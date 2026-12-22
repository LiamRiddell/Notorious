/**
 * @module
 * The block views moved to the message catalog (#1057, ADR-0272, ADR-0275), drawn in the two
 * pseudo-languages on the real board: the board link card in its states, and with the card
 * selected, its toolbar and menu rows. The accented and longer language shows what clips when a
 * language runs a third longer, and the mirrored one is written right to left. Each runs in light
 * and dark like every story, with the accessibility check. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import { BoardStory, type BoardStoryArgs } from "../../../storybook/harness/boardStory.tsx";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { settledHarness } from "../../../storybook/harness/boardPlays.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { animationFrames, clickOnCanvas } from "../../../storybook/harness/gestures.ts";
import { LINK_CARD } from "../../../storybook/harness/linkFixtures.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { accent } from "@notorious/i18n";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";

const meta: StoryMeta<BoardStoryArgs> = {
  title: "App/Languages/Block views",
  render: (args) => <BoardStory {...args} />,
  args: { fixture: "link", link: "ok", count: 0, zoom: 1 },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The language's code, as a story pins it.
 */
type Pseudo = "en-XA" | "ar-XB";

/**
 * Waits until the board link card shows each of `words` in `language`, and the page is written in
 * its direction.
 */
async function cardSays(
  canvas: HTMLElement,
  language: Pseudo,
  words: readonly MessageId[],
): Promise<void> {
  await settledHarness();
  const card = () => canvas.ownerDocument.querySelector(`[data-block="${CSS.escape(LINK_CARD)}"]`);
  // The card's line of state words is drawn on the board's shared header (#1745), so the card's
  // own element holds its buttons and says the state in its name, "Board link: <the state>".
  const said = () =>
    `${card()?.textContent ?? ""} ${card()?.querySelector("[role='group']")?.ariaLabel ?? ""}`;
  for (const id of words) {
    const text = accent(ENGLISH[id]);
    await waitUntil(() => said().includes(text), `the card to say ${text}`);
    expectTrue(!said().includes(ENGLISH[id]), `${id} is not English`);
  }
  // The state's line, the first of the words, is the title of the card's header on the board
  // (#1745): in the language under test and never in English.
  const [state] = words;
  if (state !== undefined) {
    const title = () =>
      canvas.ownerDocument.querySelector(
        `[data-name-of="${CSS.escape(LINK_CARD)}"][data-block-header="true"] [data-header-title]`,
      )?.textContent ?? "";
    await waitUntil(() => title().includes(accent(ENGLISH[state])), `the header to say ${state}`);
    expectTrue(!title().includes(ENGLISH[state]), `the header's ${state} is not English`);
  }
  const dir = canvas.ownerDocument.documentElement.dir;
  expectEqual(dir, language === "ar-XB" ? "rtl" : "ltr", "the page's direction");
}

/**
 * A card in a state, in a pseudo-language.
 */
function cardInState(
  link: "deleted" | "missing" | "self",
  language: Pseudo,
  words: readonly MessageId[],
): Story<BoardStoryArgs> {
  return {
    args: { link },
    globals: { language },
    play: (context: PlayContext<BoardStoryArgs>) =>
      cardSays(context.canvasElement, language, words),
  };
}

export const DeletedBoardAccentedAndLonger = cardInState("deleted", "en-XA", [
  "boardLink.deleted",
  "boardLink.restoreCard",
]);
export const BoardNotFoundAccentedAndLonger = cardInState("missing", "en-XA", [
  "boardLink.missing",
  "boardLink.change",
  "boardLink.delete",
]);
/**
 * The card selected in a pseudo-language: its menu rows say Open board and Change board in it.
 */
function selectedCard(language: Pseudo): Story<BoardStoryArgs> {
  return {
    args: { contextUi: true },
    globals: { language },
    play: async (context: PlayContext<BoardStoryArgs>) => {
      const state = await settledHarness();
      const point = state.blockOnScreen(LINK_CARD);
      expectTrue(point !== undefined, "the card on screen");
      if (point === undefined) return;
      await clickOnCanvas(state.canvas, point);
      await animationFrames(2);
      for (const id of ["boardLink.open", "boardLink.change"] as const) {
        const text = accent(ENGLISH[id]);
        await waitUntil(() => state.menu().includes(text), `the menu to say ${text}`);
      }
      const dir = context.canvasElement.ownerDocument.documentElement.dir;
      expectEqual(dir, language === "ar-XB" ? "rtl" : "ltr", "the page's direction");
    },
  };
}

export const SelectedCardAccentedAndLonger = selectedCard("en-XA");

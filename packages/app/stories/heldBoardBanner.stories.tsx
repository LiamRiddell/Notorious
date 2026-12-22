/**
 * @module
 * The calm banner on a board whose edits wait for a plugin update (#3565, ADR-0319, ADR-0408): the
 * work is safe, said first, then what waits and what ends the wait. Stories: shown on a held board,
 * nothing on a board the list does not name, and the list emptied while the banner shows. Each runs
 * in light and dark like every story (storybook/scripts/interactionTests.ts). Story files import
 * the harness, the kit and the surface under test (tools/boundaries.ts, ADR-0020).
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { HeldBoardBanner } from "../src/heldBoardBanner.tsx";

/**
 * What a story is given: the board shown, and the boards the core says are held.
 */
interface HeldArgs {
  readonly document: string;
  readonly held: readonly string[];
  readonly emptied?: boolean;
  readonly rearm?: boolean;
}

const SHOWN = "01JB8Q00000000000000000BRD";

const meta: StoryMeta<HeldArgs> = {
  title: "App/Edits held for an update",
  render: (args) =>
    args.emptied === true || args.rearm === true
      ? <Emptied document={args.document} held={args.held} rearm={args.rearm === true} />
      : (
        <div className="nui-canvas relative h-64">
          <HeldBoardBanner document={args.document} held={args.held} />
        </div>
      ),
  args: { document: SHOWN, held: [SHOWN] },
};

export default meta;

/**
 * The banner's text, once its words are in. A banner joins the page's one banner lane, outside the
 * story's own element (#1714), and that lane is kept for every story of the page, so the banner is
 * read from the page.
 */
async function bannerText(): Promise<string> {
  const banner = () => document.querySelector("[data-held-board-banner]");
  for (let tries = 0; tries < 40 && banner() === null; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return banner()?.textContent ?? "";
}

/**
 * Polls `ready` every 50 ms for up to two seconds; whether it held.
 */
async function waitFor(ready: () => boolean): Promise<boolean> {
  for (let tries = 0; tries < 40 && !ready(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return ready();
}

/**
 * Whether no such banner is on the page.
 */
function bannerGone(): boolean {
  return document.querySelector("[data-held-board-banner]") === null;
}

/**
 * The board shown is held: the work is safe, then what waits and what ends the wait.
 */
export const Held: Story<HeldArgs> = {
  name: "Edits wait for the update",
  play: async () => {
    const text = await bannerText();
    expectTrue(text.includes("Your work is safe"), "it says the work is safe first");
    expectTrue(text.includes("Some edits on this board wait for the update"), "it says what waits");
    expectTrue(text.includes("update Notorious"), "it says what ends the wait");
    expectTrue(!text.includes("<"), "no markup in the words");
  },
};

/**
 * Another board is held, this one is not: no banner.
 */
export const OtherBoard: Story<HeldArgs> = {
  name: "Another board is held",
  args: { held: ["01JB8Q00000000000000000BR2"] },
  play: async () => {
    // Poll a short while for a banner that should not come.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expectTrue(bannerGone(), "no banner");
  },
};

/**
 * A story's page: the banner and a button that stands for the last held chunk being let go.
 */
function Emptied(
  props: {
    readonly document: string;
    readonly held: readonly string[];
    readonly rearm: boolean;
  },
): ReactNode {
  const [held, setHeld] = useState(props.held);
  return (
    <div className="nui-canvas relative h-64">
      <HeldBoardBanner document={props.document} held={held} />
      <div data-release-slot="" className="absolute bottom-4 start-4">
        <Nui.Button variant="outline" size="sm" onClick={() => setHeld([])}>
          Release
        </Nui.Button>
        {props.rearm && (
          <span data-hold-slot="">
            <Nui.Button variant="outline" size="sm" onClick={() => setHeld(props.held)}>
              Hold
            </Nui.Button>
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The held list is emptied while the banner shows: the banner goes by itself.
 */
export const EmptiedWhileShown: Story<HeldArgs> = {
  name: "The list empties while shown",
  args: { emptied: true },
  play: async (context) => {
    expectTrue((await bannerText()).includes("Your work is safe"), "it shows first");
    context.canvasElement.querySelector<HTMLElement>("[data-release-slot] button")?.click();
    expectTrue(await waitFor(bannerGone), "it goes when nothing is held");
  },
};

/**
 * Closing the banner hides it; once the list empties and the board is held again it shows again.
 */
export const CloseAndRearm: Story<HeldArgs> = {
  name: "Close, then held again",
  args: { rearm: true },
  play: async (context) => {
    expectTrue((await bannerText()).includes("Your work is safe"), "it shows first");
    // The banner's only button is its dismiss button.
    const close = document.querySelector("[data-held-board-banner] button");
    expectTrue(close instanceof HTMLElement, "the banner has a Close button");
    if (close instanceof HTMLElement) close.click();
    expectTrue(await waitFor(bannerGone), "it is closed");
    context.canvasElement.querySelector<HTMLElement>("[data-release-slot] button")?.click();
    await new Promise((resolve) => setTimeout(resolve, 200));
    context.canvasElement.querySelector<HTMLElement>("[data-hold-slot] button")?.click();
    expectTrue(await waitFor(() => !bannerGone()), "held again shows it again");
  },
};

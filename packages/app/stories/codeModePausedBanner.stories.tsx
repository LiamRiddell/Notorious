/**
 * @module
 * The calm banner for Code Mode pausing itself (#3429, ADR-0319): the work is safe first, then what
 * paused and that it starts again by itself. Each story runs in light and dark like every story
 * (storybook/scripts/interactionTests.ts). Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { type ReactNode, useState } from "react";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { CodeModePausedBanner } from "../src/codeModePausedBanner.tsx";

/**
 * What a story is given: whether Code Mode is paused.
 */
interface PausedArgs {
  readonly paused: boolean;
  readonly toggled?: boolean;
}

const meta: StoryMeta<PausedArgs> = {
  title: "App/Code Mode paused",
  render: (args) =>
    args.toggled === true ? <Toggled /> : (
      <div className="nui-canvas relative h-64">
        <CodeModePausedBanner paused={args.paused} />
      </div>
    ),
  args: { paused: true },
};

export default meta;

/**
 * The banner's text, once its words are in. A banner joins the page's one banner lane, outside the
 * story's own element (#1714), and the lane is kept for every story of the page, so the banner is
 * read from the page.
 */
async function bannerText(): Promise<string> {
  const banner = () => document.querySelector("[data-code-mode-paused-banner]");
  for (let tries = 0; tries < 40 && banner() === null; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return banner()?.textContent ?? "";
}

/**
 * Whether no banner is on the page.
 */
function bannerGone(): boolean {
  return document.querySelector("[data-code-mode-paused-banner]") === null;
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
 * Waits for `count` animation frames, so the page has drawn what a click changed.
 */
async function nextFrames(count: number): Promise<void> {
  for (let frame = 0; frame < count; frame++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
}

/**
 * Waits for the banner to be gone, then checks it stays gone over a few more polls.
 */
async function staysAbsent(): Promise<boolean> {
  if (!(await waitFor(bannerGone))) return false;
  for (let tries = 0; tries < 4; tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (!bannerGone()) return false;
  }
  return true;
}

/**
 * Code Mode is paused: the work is safe, said first, and nothing is asked of the person.
 */
export const Paused: Story<PausedArgs> = {
  name: "Paused",
  play: async () => {
    const text = await bannerText();
    expectTrue(text.includes("Your work is safe"), "it says the work is safe first");
    expectTrue(text.includes("starts again by itself"), "it says it comes back");
    expectTrue(!text.includes("<"), "no markup in the words");
  },
};

/**
 * Code Mode is running: no banner.
 */
export const Running: Story<PausedArgs> = {
  name: "Not paused",
  args: { paused: false },
  play: async () => {
    // Once the lane is empty it must stay empty: poll a short while for a banner that should not come.
    expectTrue(await staysAbsent(), "no banner");
  },
};

/**
 * A story's page: the banner and two buttons that stand for the pause beginning and ending.
 */
function Toggled(): ReactNode {
  const [paused, setPaused] = useState(true);
  return (
    <div className="nui-canvas relative h-64">
      <CodeModePausedBanner paused={paused} />
      <button type="button" data-end onClick={() => setPaused(false)}>End pause</button>
      <button type="button" data-begin onClick={() => setPaused(true)}>Begin pause</button>
    </div>
  );
}

/**
 * Closing the banner hides it; once the pause ends and a new one begins it shows again.
 */
export const CloseAndRearm: Story<PausedArgs> = {
  name: "Close, then a new pause",
  args: { paused: true, toggled: true },
  play: async (context) => {
    expectTrue((await bannerText()).includes("Your work is safe"), "it shows first");
    // The banner's only button is its dismiss button.
    const close = document.querySelector("[data-code-mode-paused-banner] button");
    expectTrue(close instanceof HTMLElement, "the banner has a Close button");
    if (close instanceof HTMLElement) close.click();
    expectTrue(await waitFor(() => bannerGone()), "it is closed");
    context.canvasElement.querySelector<HTMLElement>("[data-end]")?.click();
    // Let the page draw the ended pause before a new one begins, as time passes between pauses.
    await nextFrames(3);
    context.canvasElement.querySelector<HTMLElement>("[data-begin]")?.click();
    const shown = await waitFor(() => !bannerGone());
    expectTrue(shown, "a new pause shows it again");
  },
};

/// <reference lib="dom" />
/**
 * @module
 * Stories that make the browser go silent, to prove the watchdog of a story run with a real run
 * (storybook/scripts/silentBrowser.ts, docs/architecture/storybook-ci.md). They are not among the
 * normal stories: Storybook lists this file only for a run started with
 * `NOTORIOUS_STORYBOOK_FIXTURES=silent-browser` (`deno task storybook:silent-proof` starts one), and
 * the file filter `silentBrowser` picks it.
 *
 * One story asks the address `STORYBOOK_SILENT_BROWSER_STATE` names whether to go silent. On `spin` it
 * spins the page's one thread for good, so the page answers nothing and holds its connection open,
 * as a hung page does on a hosted runner; the story's own time limit cannot end it, since a timer in
 * a spinning page never fires. With no address, or any other answer, the story does nothing and
 * passes.
 */
import { expectTrue } from "../harness/assertions.ts";
import type { Story, StoryMeta } from "../harness/storyTypes.ts";
import { shouldSpin, stateAddress } from "./silentState.ts";

declare global {
  interface ImportMeta {
    /**
     * The variables Vite hands the page: those whose names start with `STORYBOOK_`.
     */
    readonly env?: unknown;
  }
}

/**
 * What a story is given: nothing.
 */
type NoArgs = Record<string, never>;

const meta: StoryMeta<NoArgs> = {
  title: "Fixtures/Silent browser",
  render: () => <p>The page the watchdog is proved with.</p>,
  parameters: { layout: "centered" },
};

export default meta;

/**
 * A story that passes before the page goes silent.
 */
export const PassesFirst: Story<NoArgs> = {
  name: "Passes first",
  play: () => {
    expectTrue(true, "the page answers");
    return Promise.resolve();
  },
};

/**
 * The story that spins the page when the proof run says so.
 */
export const GoesSilent: Story<NoArgs> = {
  name: "Goes silent",
  play: async () => {
    const address = stateAddress(import.meta.env);
    if (address === null) return;
    const answer = await (await fetch(address)).text();
    let turns = 0;
    // Nothing else runs on the page while this loop does: no timer, no message, no reply.
    while (shouldSpin(answer) && Date.now() > 0) turns += 1;
    expectTrue(turns === 0, "the page not to spin");
  },
};

/**
 * A story that passes once the page is back, or in the file's next run.
 */
export const PassesLast: Story<NoArgs> = {
  name: "Passes last",
  play: () => {
    expectTrue(true, "the page answers again");
    return Promise.resolve();
  },
};

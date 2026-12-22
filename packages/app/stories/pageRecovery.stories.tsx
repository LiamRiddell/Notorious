/**
 * @module
 * The page's watchdog as the person sees it (#1275): one region that throws is replaced by its
 * calm card with Try again while the rest of the window keeps working, a panel's card floats over
 * the board, Try again draws the region afresh, a page the host reloaded says "Notorious
 * recovered. Your work is safe." and the banner fades by itself, and a page that can no longer
 * run, once the host stopped reloading it, shows the crash screen naming the window. No stack is
 * ever on screen. Every story runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { type ReactNode, useEffect } from "react";
import { Nui } from "@notorious/ui/kit";
import { StoryMinimalTitleBar } from "../../../storybook/harness/chromeStory.tsx";
import { RecoveredNotice, RegionBoundary } from "../src/regionBoundary.tsx";
import { RECOVERED } from "../src/pageWatchPart.ts";
import { useAppStore } from "../src/store/appStore.ts";

/**
 * What a story draws: two regions with one broken, a broken panel over a board, the banner after
 * a recovery, or the whole page broken.
 */
interface RecoveryArgs {
  readonly view: "region" | "panel" | "recovered" | "page";
}

/**
 * Whether the broken part throws while drawing, so Try again can find it fixed.
 */
const BROKEN = { throws: true };

/**
 * What the boundaries reported, newest last.
 */
const REPORTS: string[] = [];

/**
 * A part that throws while drawing, with a stack under the home folder, until it is fixed.
 */
function Broken(props: { readonly label: string }): ReactNode {
  if (BROKEN.throws) {
    const error = new TypeError("Cannot read properties of undefined (reading 'blocks')");
    error.stack = `${error.message}\n    at Broken (file:///C:/Users/sam/app.js:1:1)`;
    throw error;
  }
  return <p className="m-0 text-body text-foreground">{props.label}</p>;
}

/**
 * The boundary's report in a story: kept, and for the whole page, the host stopping the reloads.
 */
function report(code: string, _thrown: unknown, region = ""): void {
  REPORTS.push(`${code} ${region}`.trim());
  if (code === "page.failed") useAppStore.getState().fail("");
}

/**
 * The view the story last drew, so a story drawn after another starts from its own state.
 */
let drawn: RecoveryArgs["view"] | null = null;

/**
 * Starts the story's state over when another story drew last: the part broken, no reports, no
 * failure, and the banner only for the recovered story. It runs while drawing, before anything
 * the drawing reports.
 */
function startOver(view: RecoveryArgs["view"]): void {
  if (drawn === view) return;
  drawn = view;
  BROKEN.throws = true;
  REPORTS.length = 0;
  useAppStore.setState({ failure: null });
  RECOVERED.set(view === "recovered");
}

/**
 * The story's view.
 */
function View(props: RecoveryArgs): ReactNode {
  startOver(props.view);
  // Leaving the story lets the next drawing of it start over.
  useEffect(() => () => void (drawn = null), []);
  if (props.view === "recovered") {
    return (
      <div className="p-6">
        <p className="m-0 text-body text-foreground">Home, opened again with its state.</p>
        <RecoveredNotice />
      </div>
    );
  }
  if (props.view === "page") {
    return (
      <RegionBoundary region="page" report={report}>
        <Broken label="The app" />
      </RegionBoundary>
    );
  }
  const region = props.view === "panel" ? "layers" : "screen";
  return (
    <div className="flex gap-6 p-6">
      <Nui.Surface variant="card" padding="5">
        <p className="m-0 text-body text-foreground">The rest of the window keeps working.</p>
        <Nui.Button variant="outline">Still here</Nui.Button>
      </Nui.Surface>
      <RegionBoundary region={region} report={report}>
        <Broken label="The region, drawn afresh" />
      </RegionBoundary>
    </div>
  );
}

const meta: StoryMeta<RecoveryArgs> = {
  title: "App/Page recovery",
  render: (args) => (
    <div className="nui-app nui-root h-screen">
      <StoryMinimalTitleBar />
      <View {...args} />
    </div>
  ),
  args: { view: "region" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The page's text once it says `expected`, waited for a moment, since the screens arrive late.
 */
async function textWith(context: PlayContext<RecoveryArgs>, expected: string): Promise<string> {
  const page = context.canvasElement.ownerDocument;
  for (let tries = 0; tries < 60; tries++) {
    const text = page.body.textContent ?? "";
    if (text.includes(expected)) return text;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return page.body.textContent ?? "";
}

/**
 * The page's button named `label`.
 */
function button(context: PlayContext<RecoveryArgs>, label: string): HTMLButtonElement | undefined {
  return [...context.canvasElement.ownerDocument.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) => candidate.textContent?.trim() === label);
}

/**
 * A region that throws: its card alone, the rest working, and Try again drawing it afresh.
 */
export const RegionCardTryAgain: Story<RecoveryArgs> = {
  name: "A region that throws, then Try again",
  play: async (context) => {
    const text = await textWith(context, "Something went wrong here");
    expectTrue(text.includes("Notorious recovered. Your work is saved."), "the calm words");
    expectTrue(text.includes("The rest of the window keeps working."), "the rest is drawn");
    expectTrue(button(context, "Still here") !== undefined, "and its controls work");
    expectTrue(!text.includes("Cannot read properties"), "never the message on screen");
    expectTrue(!text.includes("sam"), "never a stack or a home folder");
    expectTrue(REPORTS.includes("region.failed screen"), "reported to the crash log");
    const card = context.canvasElement.ownerDocument.querySelector('[role="alert"]');
    expectTrue(card?.closest(".fixed") === null, "the screen's card takes its place");
    BROKEN.throws = false;
    button(context, "Try again")?.click();
    const after = await textWith(context, "The region, drawn afresh");
    expectTrue(after.includes("The region, drawn afresh"), "drawn afresh");
    expectTrue(!after.includes("Something went wrong here"), "the card is gone");
  },
};

/**
 * A panel that throws: its card floats over the board rather than taking the layout's place.
 */
export const PanelCardFloats: Story<RecoveryArgs> = {
  name: "A panel that throws floats its card",
  args: { view: "panel" },
  play: async (context) => {
    await textWith(context, "Something went wrong here");
    const card = context.canvasElement.ownerDocument.querySelector('[role="alert"]');
    expectTrue(card?.closest(".fixed") !== null, "the card floats over the board");
    expectTrue(REPORTS.includes("region.failed layers"), "the panel is named in the report");
    expectTrue(button(context, "Try again") !== undefined, "with Try again");
  },
};

/**
 * After the host reloaded the page: the banner says so, then fades by itself.
 */
export const RecoveredBannerFades: Story<RecoveryArgs> = {
  name: "Recovered by itself: the banner, then gone",
  args: { view: "recovered" },
  play: async (context) => {
    const text = await textWith(context, "Notorious recovered. Your work is safe.");
    expectTrue(text.includes("Notorious recovered. Your work is safe."), "the banner");
    expectTrue(text.includes("Home, opened again with its state."), "over the screen");
    await new Promise((resolve) => setTimeout(resolve, 4_600));
    const later = context.canvasElement.ownerDocument.body.textContent ?? "";
    expectTrue(!later.includes("Notorious recovered."), "it faded by itself");
  },
};

/**
 * The whole page failing three times in a minute: the crash screen, naming the window.
 */
export const PageStopped: Story<RecoveryArgs> = {
  name: "The page stopped: the crash screen",
  args: { view: "page" },
  play: async (context) => {
    const text = await textWith(context, "Notorious crashed");
    expectTrue(text.includes("Notorious crashed"), "the crash screen");
    expectTrue(REPORTS.includes("page.failed page"), "reported as the page failing");
    const reload = button(context, "Reload");
    const details = button(context, "Details");
    expectTrue(reload !== undefined && details !== undefined, "Details and Reload");
    details?.click();
    const opened = await textWith(context, "What happened");
    expectTrue(opened.includes("The window, which draws your boards"), "the window stopped");
    expectTrue(!opened.includes("Cannot read properties"), "the thrown message stays off it");
  },
};

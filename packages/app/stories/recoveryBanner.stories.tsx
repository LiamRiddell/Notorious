/**
 * @module
 * The calm banner of the host's watchdog (#1273): nothing while the core restarts by itself (the
 * connection banner says it), "Notorious recovered" once it is back, which goes after four seconds, and nothing on
 * screen of its own once the core was left stopped (the page shows the crash screen) or is back
 * after that (the page starts over). Each story plays the watchdog's words into the banner over a
 * board-sized ground; one plays them during the first setup, where no banner shows (#4212).
 * Every story runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { type ReactNode, useLayoutEffect, useState } from "react";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { StoryMinimalTitleBar } from "../../../storybook/harness/chromeStory.tsx";
import { CoreRecovery } from "../src/coreFailure.tsx";
import { useCrashWords } from "../src/crashParts.tsx";
import { RECOVERED_SHOWN_MS, RecoveryBanner, type RecoveryWord } from "../src/recoveryBanner.tsx";
import { useAppStore } from "../src/store/appStore.ts";

/**
 * What a story plays: the watchdog's words, in order, a short moment apart.
 */
interface BannerArgs {
  readonly said: readonly RecoveryWord[];
  /**
   * Draws the app's own recovery part with the first setup on; the play function says the words.
   */
  readonly duringSetup?: boolean;
}

/**
 * The listeners of the story's watchdog, by story, so a play function can say a word later.
 */
const LISTENERS = new Set<(word: RecoveryWord) => void>();

/**
 * Says `word` to the banner, as the bridge does when an events answer carries it.
 */
function say(word: RecoveryWord): void {
  for (const listener of [...LISTENERS]) listener(word);
}

/**
 * The banner over a ground, with what the page was asked to do written under it.
 */
function Harness(props: BannerArgs): ReactNode {
  const words = useCrashWords();
  const [asked, setAsked] = useState<string[]>([]);
  const [follow] = useState(() => {
    let said = false;
    return (listener: (word: RecoveryWord) => void) => {
      LISTENERS.add(listener);
      // The story's words are said once, the first time the banner listens; the banner listens
      // again each time the page draws, as the app's does.
      if (!said) {
        said = true;
        setTimeout(() =>
          props.said.forEach((word, index) => setTimeout(() => say(word), index * 50))
        );
      }
      return () => LISTENERS.delete(listener);
    };
  });
  return (
    <div className="nui-app nui-root h-screen bg-background">
      <StoryMinimalTitleBar />
      <RecoveryBanner
        follow={follow}
        words={words}
        onStopped={() => setAsked((done) => [...done, "crash screen"])}
        onBack={() => setAsked((done) => [...done, "start over"])}
      />
      <p className="p-6 text-small text-muted-foreground" data-asked>{asked.join(", ")}</p>
    </div>
  );
}

const meta: StoryMeta<BannerArgs> = {
  title: "App/Recovery banner",
  render: (args) => args.duringSetup ? <DuringSetupHarness /> : <Harness {...args} />,
  args: { said: ["restarting"] },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The page's text once it says `expected`, or after two seconds.
 */
async function textWith(context: PlayContext<BannerArgs>, expected: string): Promise<string> {
  const page = context.canvasElement.ownerDocument;
  for (let tries = 0; tries < 40; tries++) {
    const text = page.body.textContent ?? "";
    if (text.includes(expected)) return text;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return page.body.textContent ?? "";
}

/**
 * What the page was asked to do, as the harness writes it.
 */
function asked(context: PlayContext<BannerArgs>): string {
  return context.canvasElement.ownerDocument.querySelector("[data-asked]")?.textContent ?? "";
}

/**
 * The core restarts: this banner says nothing, as the connection banner under the title bar says
 * it (`App/Connection banner`), so one loss has one banner.
 */
export const Restarting: Story<BannerArgs> = {
  name: "Nothing while the core restarts",
  play: async (context) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    const text = context.canvasElement.ownerDocument.body.textContent ?? "";
    expectTrue(!text.includes("Reconnecting…") && !text.includes("recovered"), "no banner");
  },
};

/**
 * The core is back: "Notorious recovered", gone after four seconds.
 */
export const Recovered: Story<BannerArgs> = {
  name: "Notorious recovered, then gone",
  args: { said: ["restarting", "recovered"] },
  play: async (context) => {
    const text = await textWith(context, "Notorious recovered");
    expectTrue(text.includes("Notorious recovered"), "the title");
    expectTrue(!text.includes("Reconnecting…"), "never Reconnecting");
    await new Promise((resolve) => setTimeout(resolve, RECOVERED_SHOWN_MS + 300));
    const later = context.canvasElement.ownerDocument.body.textContent ?? "";
    expectTrue(!later.includes("Notorious recovered"), "gone after four seconds");
  },
};

/**
 * The core was left stopped: no banner, and the page is asked for the crash screen; once it is
 * back after all (another window's Reload), the page is asked to start over.
 */
export const StoppedThenBack: Story<BannerArgs> = {
  name: "Stopped: the crash screen, then back: start over",
  args: { said: ["restarting", "stopped"] },
  play: async (context) => {
    await textWith(context, "crash screen");
    const text = context.canvasElement.ownerDocument.body.textContent ?? "";
    expectTrue(asked(context) === "crash screen", "the page shows the crash screen");
    expectTrue(!text.includes("Reconnecting…"), "the banner goes");
    say("recovered");
    await textWith(context, "start over");
    expectTrue(asked(context) === "crash screen, start over", "the page starts over");
    expectTrue(
      !(context.canvasElement.ownerDocument.body.textContent ?? "").includes(
        "Notorious recovered",
      ),
      "no banner over a page that starts over",
    );
  },
};

/**
 * Nothing said: nothing drawn.
 */
export const Quiet: Story<BannerArgs> = {
  name: "Nothing to say",
  args: { said: [] },
  play: async (context) => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    const text = context.canvasElement.ownerDocument.body.textContent ?? "";
    expectTrue(!text.includes("Reconnecting…") && !text.includes("recovered"), "no banner");
  },
};

/**
 * The bridge the app's own recovery part listens to, played by `say`.
 */
const BRIDGE = {
  onRecovery: (listener: (word: RecoveryWord) => void) => {
    LISTENERS.add(listener);
    return () => LISTENERS.delete(listener);
  },
};

/**
 * The app's own recovery part while the first setup is on, with the app's failure written under it.
 */
function DuringSetupHarness(): ReactNode {
  const failure = useAppStore((state) => state.failure);
  useLayoutEffect(() => {
    useAppStore.getState().setOnboarding({ step: 1, board: null });
    return () => useAppStore.setState({ onboarding: null, failure: null });
  }, []);
  return (
    <div className="nui-app nui-root h-screen bg-background">
      <StoryMinimalTitleBar />
      <CoreRecovery bridge={BRIDGE} />
      <p className="p-6 text-small text-muted-foreground" data-asked>{failure}</p>
    </div>
  );
}

/**
 * During the first setup the core's return is not told, but a core left stopped still is: the
 * banner is quiet, not gone.
 */
export const DuringSetup: Story<BannerArgs> = {
  name: "Quiet during the first setup, but a stopped core is still told",
  args: { duringSetup: true },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(() => LISTENERS.size > 0, "the banner to listen");
    say("restarting");
    say("recovered");
    await new Promise((resolve) => setTimeout(resolve, 300));
    expectTrue(!(page.body.textContent ?? "").includes("Notorious recovered"), "no banner");
    say("stopped");
    await waitUntil(() => asked(context) === "core.stopped", "the crash screen to be asked for");
  },
};

/**
 * @module
 * The board's panels and chrome moved to the message catalog (#1057, ADR-0272, ADR-0275), drawn in
 * the two pseudo-languages: the accented and longer one shows what clips when a language runs a
 * third longer, and the mirrored one is written right to left. The banner for an earlier version
 * keeps beside the open Frames panel in both (#1185). Each runs in light and dark like
 * every story, with the accessibility check. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { useMemo, useRef } from "react";
import { accent } from "@notorious/i18n";
import { speaksPluginWords } from "../../../storybook/harness/pluginLanguagePlays.ts";
import { expectBannerBesidePanel } from "../../../storybook/harness/bannerPlacement.ts";
// The timers plugin's card, which the board draws over it (ADR-0364).
import { TimerCard } from "../../../storybook/harness/boardTimerStory.tsx";
// The history plugin's banner over a past moment (ADR-0378).
import { PastBanner } from "../../../storybook/harness/recordPanelStory.tsx";
// The frames plugin's Frames panel, which the board docks at its edge (ADR-0399).
import { EmptyFramesPanel } from "../../../storybook/harness/framesPanelStory.tsx";
import { BannerLaneHost } from "../src/bannerSlot.tsx";
import { CanvasInsets } from "../src/canvasInsets.ts";
import { ENGLISH, type MessageId } from "../src/messages/english.ts";
import { PeopleBar } from "../src/peopleBar.tsx";
import { ZoomMenu } from "../src/zoomMenu.tsx";

/**
 * Which part of the board a story draws.
 */
interface PanelArgs {
  readonly screen: "panels" | "chrome";
}

const NOTHING = () => {};

/**
 * The panels a button opens, over a board's ground: the empty Frames panel and the banner shown
 * while an earlier version is looked at.
 */
function Panels() {
  // The Frames panel registers its rectangle as on a board, so the banner keeps beside it.
  const insets = useMemo(() => new CanvasInsets(), []);
  const surface = useRef<HTMLDivElement>(null);
  return (
    <div ref={surface} style={{ position: "relative", height: 520, width: "100%" }}>
      <BannerLaneHost insets={insets} surface={surface} />
      <PastBanner time={null} back={NOTHING} insets={insets} surface={surface} />
      <EmptyFramesPanel insets={insets} surface={surface} />
    </div>
  );
}

/**
 * The chrome that floats over a board: the timer's card, the people bar and the zoom menu.
 */
function Chrome() {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16, padding: 16, width: 360 }}>
      <TimerCard
        shown={{
          timer: { left: 90_000, length: 120_000, paused: false, at: 0 },
          owner: "s1",
          name: "Ayo",
          own: true,
        }}
        run={NOTHING}
        now={() =>
          0}
        chime={NOTHING}
      />
      <PeopleBar
        peers={[{
          session: "s2",
          name: "Research agent",
          kind: "agent",
          cursor: null,
          selection: [],
        }]}
        own={null}
        run={NOTHING}
      />
      <ZoomMenu
        percent={100}
        run={NOTHING}
        selected
        startView={false}
        opener={null}
        onClose={NOTHING}
      />
    </div>
  );
}

/**
 * One of the parts.
 */
function PanelStory(args: PanelArgs) {
  return args.screen === "panels" ? <Panels /> : <Chrome />;
}

const meta: StoryMeta<PanelArgs> = {
  title: "App/Languages/Board panels",
  render: (args) => <PanelStory {...args} />,
  args: { screen: "panels" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits, up to three seconds, until the page shows `text`: the language is applied once the
 * story has drawn, and the words follow.
 */
async function waitForText(canvas: HTMLElement, text: string): Promise<void> {
  const page = canvas.ownerDocument.body;
  for (let tries = 0; tries < 60; tries += 1) {
    if ((page.textContent ?? "").includes(text)) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expectTrue(false, `the page shows "${text}"`);
}

/**
 * A story of a part of the board in a language: the page shows the language's words and writes in
 * its direction.
 */
function inLanguage(
  screen: PanelArgs["screen"],
  language: "en-XA" | "ar-XB",
  words: readonly MessageId[],
  pluginWords: readonly string[] = [],
): Story<PanelArgs> {
  return {
    args: { screen },
    globals: { language },
    play: async (context: PlayContext<PanelArgs>) => {
      for (const id of words) await waitForText(context.canvasElement, accent(ENGLISH[id]));
      // The plugins' parts drawn here say their own words (ADR-0401).
      await speaksPluginWords(language, pluginWords)(context);
      const dir = context.canvasElement.ownerDocument.documentElement.dir;
      expectEqual(dir, language === "ar-XB" ? "rtl" : "ltr", "the page's direction");
      if (screen === "panels") await expectBannerBesidePanel("[data-frames-panel]");
    },
  };
}

// The Frames panel and the past banner drawn here say the frames and history plugins' words, and
// the timer card the timers plugin's (ADR-0401).
const PANEL_PLUGIN_WORDS = ["frm.none", "frm.hint", "rec.lookNote"] as const;
const CHROME_WORDS = ["zm.fit", "zm.selection"] as const;
const CHROME_PLUGIN_WORDS = ["tmr.byYou"] as const;

export const PanelsAccentedAndLonger = inLanguage("panels", "en-XA", [], PANEL_PLUGIN_WORDS);
export const ChromeAccentedAndLonger = inLanguage(
  "chrome",
  "en-XA",
  CHROME_WORDS,
  CHROME_PLUGIN_WORDS,
);

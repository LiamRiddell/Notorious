/// <reference lib="dom" />
/**
 * @module
 * Storybook's preview: what every story is drawn with. The Theme switch in the toolbar picks
 * light or dark the way the app's page does (theme.ts), and every story's accessibility check
 * fails its test on any violation, so `deno task storybook:test` fails with it. Before that
 * check, every story waits for its context toolbar to be at rest (#578): Storybook runs the
 * preview's own after-play steps before the addons', so the check never sees the bar mid-fade.
 * After the play, every row of kit Buttons on the page is checked for its order: the primary is
 * the last of its row, on the right, or on the left in a page drawn right to left (#1281).
 * The viewport menu holds the test run's 1200 by 900 (viewport.ts) beside Storybook's own sizes.
 * Storybook has no second script, so the words of every plugin the app composes are handed in
 * here, as the core's slices are in hand, and every story draws them in every language (ADR-0401).
 */
import { type ReactNode, useEffect } from "react";
import { applyTheme, THEME_GLOBAL } from "./theme.ts";
import { LANGUAGE_GLOBAL, languageOf } from "./language.ts";
import { appTranslator, handInPluginWords, showLanguage } from "../../packages/app/src/language.ts";
import { PLUGIN_WORDS } from "../../apps/desktop/plugins/words.ts";
import { settleBoard } from "../harness/toolbarSettle.ts";
import { checkButtonOrder } from "../harness/buttonOrder.ts";
import { runCheck } from "../harness/storyChecks.ts";
import { chromeOverlapProblems, measureChrome } from "../harness/chromeOverlap.ts";
import { budgetFor, type LayoutShiftWatch, startLayoutShiftWatch } from "../harness/layoutShift.ts";
import { type FocusWatch, startFocusWatch } from "../harness/focusKept.ts";
import { measureTexts, textClippedProblems } from "../harness/textClipped.ts";
import { floorFor, hitTargetProblems, measureTargets } from "../harness/hitTargets.ts";
import {
  liveRegionProblems,
  type LiveRegionWatch,
  startLiveRegionWatch,
} from "../harness/liveRegionWatch.ts";
import { STORY_VIEWPORT_PARAMETER } from "./viewport.ts";
import { applyScreenSize, screenSizeOf } from "./screenSize.ts";
import { markKeyPresses } from "../../packages/ui/src/keyPress.ts";
import { watchDialogExits } from "../../packages/app/src/dialogExit.ts";
import { DocumentTooltips } from "../../packages/app/src/documentTooltips.tsx";
import { installDevice } from "../../packages/app/src/deviceStorage.ts";
import { WHEEL_ASKED_KEY } from "../../packages/app/src/wheelChoiceBanner.tsx";

handInPluginWords(PLUGIN_WORDS);
// A held Enter or Space draws a control pressed in every story, as the app page does.
markKeyPresses(document);
// A dialog or sheet that closes leaves over one beat in every story, as on the app page.
watchDialogExits(document.body);

/**
 * The part of a story's context the decorator reads.
 */
interface DecoratorContext {
  readonly globals: Readonly<Record<string, unknown>>;
  readonly parameters?: unknown;
}

/**
 * Draws a story in the theme the toolbar names.
 */
function withTheme(
  Story: () => ReactNode,
  context: DecoratorContext,
): ReactNode {
  applyTheme(document.documentElement, context.globals["theme"]);
  return <Story />;
}

/**
 * Draws a story in the screen size its parameters name (#3146): 800 by 600, or a 1200 by 900 window
 * at 200 percent zoom; a story that names none is drawn at the page's own size.
 */
function withScreenSize(Story: () => ReactNode, context: DecoratorContext): ReactNode {
  applyScreenSize(document.body, screenSizeOf(context.parameters));
  return <Story />;
}

/**
 * Draws a story in the language the toolbar names (or the story pins): the app's translator
 * shows it and the page's `lang` and `dir` follow, so a pseudo-language redraws the story's words
 * longer and the mirrored one draws it right to left. Only a change is applied.
 */
function withLanguage(
  Story: () => ReactNode,
  context: DecoratorContext,
): ReactNode {
  const code = languageOf(context.globals["language"]);
  if (appTranslator.current.language !== code) {
    void showLanguage(code, appTranslator, document);
  }
  return <Story />;
}

/**
 * The device state every story starts with: the wheel already asked about, so the first-board
 * banner (design specification 4.18.7, #2664) is not in the picture of each story that draws the
 * board's banners, and nothing else kept, as with no device state at all (`deviceStorage`), so no
 * story leaves a choice for the next. The stories of the banner itself pass a device state of
 * their own.
 */
const WHEEL_ASKED = JSON.stringify({ asked: true });
installDevice({
  getItem: (key) => key === WHEEL_ASKED_KEY ? WHEEL_ASKED : null,
  setItem: () => undefined,
});

/**
 * Draws the page's one tooltip beside every story, as the app's page does (#1698).
 */
function withTooltips(Story: () => ReactNode): ReactNode {
  return (
    <>
      <Story />
      <DocumentTooltips />
    </>
  );
}

/**
 * The watch of the story being drawn, which records the live regions that arrive with text.
 */
let liveRegionWatch: LiveRegionWatch | null = null;

/**
 * Starts the live region watch before a story draws, ending the last one (#3139).
 */
function startWatches(): void {
  liveRegionWatch?.stop();
  liveRegionWatch = startLiveRegionWatch(document.body);
  focusWatch?.stop();
  focusWatch = startFocusWatch(document);
  shiftWatch?.stop();
  shiftWatch = startLayoutShiftWatch();
}

/**
 * The watch of the layout shifts of the story being drawn (#3144).
 */
let shiftWatch: LayoutShiftWatch | null = null;

/**
 * Says, two frames after the story mounted, that its first frame has settled: a shift before it is
 * the story drawing, a shift after it is content that arrived in place (#3144).
 */
function SettledMark(): null {
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => shiftWatch?.settle());
    });
    return () => {
      cancelAnimationFrame(first);
      cancelAnimationFrame(second);
    };
  }, []);
  return null;
}

/**
 * Draws a story with the mark that tells the layout shift watch its first frame has settled.
 */
function withSettledMark(Story: () => ReactNode): ReactNode {
  return (
    <>
      <Story />
      <SettledMark />
    </>
  );
}

/**
 * Judges the layout shifts after the story's first settled frame against its budget (#3144).
 */
function checkLayoutShift(context: CheckContext): void {
  const watch = shiftWatch;
  shiftWatch = null;
  try {
    runCheck(
      "layout-shift",
      context.id,
      context.parameters,
      () => watch?.problems(budgetFor(context.parameters)) ?? [],
    );
  } finally {
    watch?.stop();
  }
}

/**
 * The watch of the keyboard in the story being drawn (#3137).
 */
let focusWatch: FocusWatch | null = null;

/**
 * Judges whether the keyboard fell to the page body when a surface took its control away (#3137).
 */
function checkFocusKept(context: CheckContext): void {
  const watch = focusWatch;
  focusWatch = null;
  try {
    runCheck("focus-kept", context.id, context.parameters, () => watch?.problems() ?? []);
  } finally {
    watch?.stop();
  }
}

/**
 * The part of a story's context the checks after it read.
 */
interface CheckContext {
  readonly id: string;
  readonly parameters: unknown;
}

/**
 * Judges the live regions that arrived with text while the story drew and played (#3139).
 */
function checkLiveRegions(context: CheckContext): void {
  const watch = liveRegionWatch;
  liveRegionWatch = null;
  try {
    runCheck(
      "live-region",
      context.id,
      context.parameters,
      () => liveRegionProblems(watch?.arrived() ?? []),
    );
  } finally {
    watch?.stop();
  }
}

/**
 * Judges the size a pointer can hit of every interactive element on the page (#3141).
 */
function checkHitTargets(context: CheckContext): void {
  const floor = floorFor(context.parameters);
  runCheck(
    "hit-target",
    context.id,
    context.parameters,
    () => hitTargetProblems(measureTargets(document, floor), floor),
  );
}

/**
 * Judges every text a box cuts or lets spill (#3132).
 */
function checkClippedText(context: CheckContext): void {
  runCheck(
    "text-clipped",
    context.id,
    context.parameters,
    () => textClippedProblems(measureTexts(document)),
  );
}

/**
 * Judges whether any two pieces of chrome overlap with no stacking allowed or declared (#3135).
 */
function checkChromeOverlap(context: CheckContext): void {
  runCheck(
    "chrome-overlap",
    context.id,
    context.parameters,
    () => chromeOverlapProblems(measureChrome(document)),
  );
}

/**
 * The preview Storybook reads.
 */
const preview = {
  globalTypes: { ...THEME_GLOBAL.globalTypes, ...LANGUAGE_GLOBAL.globalTypes },
  initialGlobals: {
    ...THEME_GLOBAL.initialGlobals,
    ...LANGUAGE_GLOBAL.initialGlobals,
  },
  decorators: [withTheme, withLanguage, withScreenSize, withTooltips, withSettledMark],
  beforeEach: [startWatches],
  afterEach: [
    () => settleBoard(),
    () => checkButtonOrder(document),
    checkLiveRegions,
    checkHitTargets,
    checkClippedText,
    checkFocusKept,
    checkLayoutShift,
    checkChromeOverlap,
  ],
  parameters: {
    // Every accessibility violation fails the story's test, in both themes.
    a11y: { test: "error" },
    controls: { expanded: true },
    // The test run's size among the viewports, which the run's globals pick (#1403).
    viewport: STORY_VIEWPORT_PARAMETER,
  },
};

export default preview;

/**
 * @module
 * The crash screen and its Details (#1282), as chosen (docs/product/ui/crash-screen/):
 * the screen with and without the repeat card, Details folded and open, Copy report on a clipboard
 * that takes the report and on one that refuses it, and the order of the buttons, the primary on
 * the right (#1281). The screen is drawn under the app's minimal title bar, as the window shows
 * it; every story runs in both themes (storybook/scripts/interactionTests.ts).
 */
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { ReactNode } from "react";
import { StoryMinimalTitleBar } from "../../../storybook/harness/chromeStory.tsx";
import type { ClipboardWriter } from "../src/clipboardText.ts";
import type { CrashFacts } from "../src/crashFacts.ts";
import { useCrashWords } from "../src/crashParts.tsx";
import { CrashScreen } from "../src/crashScreen.tsx";
import { CoreFailure } from "../src/coreFailure.tsx";

/**
 * What a crash screen story is given.
 */
interface CrashArgs {
  /**
   * What is known: the core failing today, or everything the crash log will hold.
   */
  readonly facts: "today" | "repeating";
  /**
   * Details open from the start: folded, with its technical details open, or not open.
   */
  readonly details: "none" | "folded" | "open";
  /**
   * The clipboard Copy report writes to.
   */
  readonly clipboard: "taking" | "refusing";
  /**
   * The app's own wiring (`CoreFailure`) in place of the screen with every check.
   */
  readonly wired: boolean;
  /**
   * What the system does with a press on "Tell us on GitHub": opens the browser, or declines, as
   * on a computer with no browser set (ADR-0676).
   */
  readonly opener: "opens" | "declines";
}

/**
 * The stack the stories show, its paths already under the home folder.
 */
const STACK = [
  "CoreFailed: the core stopped: Cannot read properties of undefined (reading 'blocks')",
  "    at BoardActor.apply (file:///C:/Users/Sam/AppData/Local/Notorious/app/core.js:48211:19)",
  "    at VaultService.whenKept (file:///C:/Users/Sam/AppData/Local/Notorious/app/core.js:51077:7)",
  "    at async CoreHost.#receive (file:///C:/Users/Sam/AppData/Local/Notorious/app/core.js:3120:5)",
].join("\n");

/**
 * What the window knows today, and what the crash log will add.
 */
const FACTS: Readonly<Record<CrashArgs["facts"], CrashFacts>> = {
  today: { version: "0.7.0", when: "2026-10-30T23:41:00.000Z", part: "core", technical: STACK },
  repeating: {
    version: "0.7.0",
    when: "2026-10-30T23:41:00.000Z",
    part: "core",
    platform: "Windows 11 (26200)",
    often: { today: 3, week: 3, month: 4 },
    technical: STACK,
  },
};

/**
 * A clipboard that takes the report, and one that refuses it as a webview denying access does.
 */
const CLIPBOARDS: Readonly<Record<CrashArgs["clipboard"], ClipboardWriter>> = {
  taking: { writeText: () => Promise.resolve() },
  refusing: { writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) },
};

/**
 * The screen with the story's facts and every check, with the words of the language shown.
 */
function Screen(props: CrashArgs): ReactNode {
  const words = useCrashWords();
  return (
    <CrashScreen
      words={words}
      facts={FACTS[props.facts]}
      done={{ saved: true, handled: true, report: true }}
      onReload={() => {}}
      openLink={() => props.opener === "declines" ? Promise.resolve({ shown: false }) : true}
      clipboard={CLIPBOARDS[props.clipboard]}
      {...(props.details === "none" ? {} : { details: props.details })}
    />
  );
}

/**
 * The window: the app's minimal title bar over the crash screen.
 */
const meta: StoryMeta<CrashArgs> = {
  title: "App/Crash screen",
  render: (args) => (
    <div className="nui-app nui-root h-screen">
      <StoryMinimalTitleBar />
      {args.wired
        ? <CoreFailure message={STACK} onRetry={() => {}} version="0.7.0" />
        : <Screen {...args} />}
    </div>
  ),
  args: { facts: "today", details: "none", clipboard: "taking", wired: false, opener: "opens" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The page's text; dialogs draw outside the story's element, so the whole page is read.
 */
function pageText(context: PlayContext<CrashArgs>): string {
  return context.canvasElement.ownerDocument.body.textContent ?? "";
}

/**
 * The page's button whose text is `label`, waited for a moment, since a screen may draw late.
 */
async function button(
  context: PlayContext<CrashArgs>,
  label: string,
): Promise<HTMLButtonElement | undefined> {
  const page = context.canvasElement.ownerDocument;
  for (let tries = 0; tries < 20; tries++) {
    const found = [...page.querySelectorAll<HTMLButtonElement>("button")]
      .find((candidate) => candidate.textContent?.trim() === label);
    if (found !== undefined) return found;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return undefined;
}

/**
 * Checks `first` comes before `second` in the page, in reading order.
 */
async function expectBefore(context: PlayContext<CrashArgs>, first: string, second: string) {
  const left = await button(context, first);
  const right = await button(context, second);
  expectTrue(left !== undefined && right !== undefined, `${first} and ${second} are drawn`);
  const following = left?.compareDocumentPosition(right ?? left) ?? 0;
  expectTrue((following & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, `${first}, then ${second}`);
}

/**
 * The core failing today: the title, the line with its link, the checklist, Details then Reload.
 */
export const Crashed: Story<CrashArgs> = {
  name: "Crashed, the line offers GitHub",
  play: async (context) => {
    await expectBefore(context, "Details", "Reload");
    const text = pageText(context);
    expectTrue(text.includes("Notorious crashed"), "the title");
    expectTrue(text.includes("If this keeps happening, tell us on GitHub."), "the line");
    for (
      const check of ["Your work is saved", "The crash was handled", "A report is on this computer"]
    ) {
      expectTrue(text.includes(check), `the check "${check}"`);
    }
    expectTrue(!text.includes("This keeps happening"), "no repeat card");
    const heading = context.canvasElement.querySelector("h1");
    expectTrue(heading?.textContent === "Notorious crashed", "the title is the page's h1");
  },
};

/**
 * A crash that keeps repeating: the outlined card takes the line's place.
 */
export const CrashedRepeating: Story<CrashArgs> = {
  name: "Crashed again, the repeat card",
  args: { facts: "repeating" },
  play: async (context) => {
    await expectBefore(context, "Details", "Reload");
    const text = pageText(context);
    expectTrue(text.includes("This keeps happening"), "the repeat card");
    expectTrue(text.includes("3 crashes today. Telling us helps us fix it."), "with the count");
    expectTrue(!text.includes("If this keeps happening"), "the line gives way to the card");
    expectTrue((await button(context, "Tell us on GitHub")) !== undefined, "the card's button");
  },
};

/**
 * Details from the screen, folded: the rows, the repeat card, and Close then Copy report.
 */
export const DetailsFolded: Story<CrashArgs> = {
  name: "Details, technical details folded",
  args: { facts: "repeating", details: "folded" },
  play: async (context) => {
    await expectBefore(context, "Close", "Copy report");
    const copy = await button(context, "Copy report");
    const close = await button(context, "Close");
    expectTrue(copy?.getAttribute("data-variant") === "default", "Copy report is the primary");
    expectTrue(close?.getAttribute("data-variant") === "outline", "Close is outlined");
    const text = pageText(context);
    for (const row of ["What stopped", "How often", "When", "Version", "3rd time today"]) {
      expectTrue(text.includes(row), `the row "${row}"`);
    }
    const technical = context.canvasElement.ownerDocument.querySelector("details");
    expectTrue(technical !== null && !technical.open, "the technical details are folded");
  },
};

/**
 * Details with its technical details open: the stack in mono, the home folder shortened.
 */
export const DetailsOpen: Story<CrashArgs> = {
  name: "Details, technical details open",
  args: { facts: "repeating", details: "open" },
  play: (context) => {
    const text = pageText(context);
    expectTrue(text.includes("file:///~/AppData/Local/Notorious/app/core.js"), "paths under ~");
    expectTrue(!text.includes("Sam"), "the home folder names no person");
    const technical = context.canvasElement.ownerDocument.querySelector("details");
    expectTrue(technical?.open === true, "the technical details are open");
    return Promise.resolve();
  },
};

/**
 * Details from what the window knows today: no How often, no repeat card.
 */
export const DetailsToday: Story<CrashArgs> = {
  name: "Details, what is known today",
  args: { details: "folded" },
  play: (context) => {
    const text = pageText(context);
    expectTrue(text.includes("The core, which runs your boards"), "the part that stopped");
    expectTrue(!text.includes("How often"), "no count without the crash log");
    expectTrue(!text.includes("This keeps happening"), "no repeat card");
    return Promise.resolve();
  },
};

/**
 * Presses Copy report, then answers the page's text once the clipboard answered.
 */
async function pressCopy(context: PlayContext<CrashArgs>): Promise<string> {
  const copy = await button(context, "Copy report");
  expectTrue(copy !== undefined, "Details offers Copy report");
  copy?.click();
  await new Promise((resolve) => setTimeout(resolve, 100));
  return pageText(context);
}

/**
 * The clipboard took the report: Copy report reads Copied.
 */
export const CopyTaken: Story<CrashArgs> = {
  name: "Copy report, the clipboard took it",
  args: { facts: "repeating", details: "folded", clipboard: "taking" },
  play: async (context) => {
    const text = await pressCopy(context);
    expectTrue((await button(context, "Copied")) !== undefined, "Copy report reads Copied");
    expectTrue(text.includes("Copied to the clipboard."), "and says so aloud");
    expectTrue(!text.includes("Couldn't copy the report"), "no refusal");
  },
};

/**
 * The clipboard refused: Copy report stays, a warning says what to do.
 */
export const CopyRefused: Story<CrashArgs> = {
  name: "Copy report, the clipboard refused",
  args: { facts: "repeating", details: "open", clipboard: "refusing" },
  play: async (context) => {
    const text = await pressCopy(context);
    expectTrue(!text.includes("Copied to the clipboard."), "a refused copy never reads Copied");
    expectTrue(text.includes("Couldn't copy the report"), "the refusal");
    expectTrue((await button(context, "Copy report")) !== undefined, "the button stays");
  },
};

/**
 * The system could not open the browser: a press on the line's link leaves the address to copy,
 * and Copy address reads Copied once the clipboard took it (ADR-0676).
 */
export const LinkNotOpened: Story<CrashArgs> = {
  name: "The browser could not be opened, the address is offered to copy",
  args: { opener: "declines" },
  play: async (context) => {
    expectTrue(!pageText(context).includes("Couldn't open your browser"), "nothing before a press");
    (await button(context, "tell us on GitHub"))?.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const text = pageText(context);
    expectTrue(text.includes("Couldn't open your browser."), "the plain words");
    expectTrue(text.includes("github.com/LiamRiddell/Notorious/issues/new"), "the address, whole");
    (await button(context, "Copy address"))?.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expectTrue((await button(context, "Copied")) !== undefined, "Copy address reads Copied");
    expectTrue(pageText(context).includes("Copied to the clipboard."), "and says so aloud");
  },
};

/**
 * The same notice, as it is drawn from the start where the clipboard refuses: the address is
 * there to select, with what to do.
 */
export const LinkNotCopied: Story<CrashArgs> = {
  name: "The browser could not be opened and the clipboard refuses",
  args: { opener: "declines", clipboard: "refusing" },
  play: async (context) => {
    (await button(context, "tell us on GitHub"))?.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    (await button(context, "Copy address"))?.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const text = pageText(context);
    expectTrue(text.includes("Select the address and press Ctrl+C instead."), "what to do");
    expectTrue(!text.includes("Copied to the clipboard."), "a refused copy never reads Copied");
    expectTrue((await button(context, "Copy address")) !== undefined, "the button stays");
  },
};

/**
 * The app's own wiring for a core that cannot be reached: only the save is checked off, and
 * Details opens with the core's reason.
 */
export const CoreUnreachable: Story<CrashArgs> = {
  name: "The core can't be reached, as the app wires it",
  args: { wired: true },
  play: async (context) => {
    await expectBefore(context, "Details", "Reload");
    const text = pageText(context);
    expectTrue(text.includes("Your work is saved"), "the save is checked off");
    expectTrue(!text.includes("The crash was handled"), "nothing the crash log would say");
    (await button(context, "Details"))?.click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expectTrue(pageText(context).includes("What happened"), "Details opens");
    expectTrue(pageText(context).includes("Notorious 0.7.0"), "with the version");
  },
};

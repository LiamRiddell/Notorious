/**
 * @module
 * The crash screens fed by the local crash log (#1272): Details showing the crashes since the
 * last seen with "1 of 3", Previous and Next; the crash screen, as the app wires it, checking off
 * "The crash was handled" and "A report is on this computer" once the log holds the crash; a log
 * that refuses, which leaves the screens with what they knew; and Settings' Crash reports row
 * with Clear, and Clear refused. Every story runs in both themes
 * (storybook/scripts/interactionTests.ts).
 */
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { ReactNode } from "react";
import { StoryMinimalTitleBar } from "../../../storybook/harness/chromeStory.tsx";
import type { CrashLogEntry, CrashLogRead } from "@notorious/protocol/crashLog";
import { BridgeError } from "../src/bridge.ts";
import type { CrashLogSource } from "../src/crashFacts.ts";
import { useCrashWords } from "../src/crashParts.tsx";
import { CrashDetails } from "../src/crashDetails.tsx";
import { CrashReports } from "../src/crashReports.tsx";
import { CoreFailure } from "../src/coreFailure.tsx";

/**
 * What a crash log story is given.
 */
interface LogArgs {
  /**
   * What is drawn: Details, the crash screen as the app wires it, or Settings' row.
   */
  readonly view: "details" | "screen" | "reports";
  /**
   * The log: three crashes since the last seen, the core's failure alone, empty, a log that
   * refuses every request, or one that reads but refuses Clear.
   */
  readonly log: "three" | "core" | "empty" | "refusing" | "stuck";
}

/**
 * A stack under the home folder, already written `~` by the log.
 */
const STACK = "ProtocolError: the thread stopped\n" +
  "    at Channel.#closed (file:///~/AppData/Local/Notorious/app/core.js:9121:13)";

/**
 * One answered entry, with what the test changes.
 */
function entry(change: Partial<CrashLogEntry>): CrashLogEntry {
  return {
    id: "20261030T234100000Z-core-k3j9x0qa",
    at: "2026-10-30T23:41:00.000Z",
    version: "0.8.0",
    platform: "Windows 11 (26200)",
    part: "board-worker",
    code: "worker.failed",
    did: "restart-worker",
    often: { today: 1, week: 1, month: 1 },
    technical: `worker.failed (core, recoverable); did: restart-worker\n${STACK}`,
    ...change,
  };
}

/**
 * The logs the stories read, as `app.crash.read` answers them.
 */
const LOGS: Readonly<Record<Exclude<LogArgs["log"], "refusing" | "stuck">, CrashLogRead>> = {
  three: {
    entries: [
      entry({
        id: "20261030T234100000Z-host-k3j9x0qa",
        part: "core",
        code: "core.failed",
        did: "none",
        often: { today: 3, week: 3, month: 3 },
      }),
      entry({
        id: "20261030T231000000Z-core-a1b2c3d4",
        at: "2026-10-30T23:10:00.000Z",
        part: "vault-worker",
        often: { today: 2, week: 2, month: 2 },
      }),
      entry({ id: "20261030T220000000Z-core-z9y8x7w6", at: "2026-10-30T22:00:00.000Z" }),
    ],
    unseen: 3,
    total: 7,
  },
  core: {
    entries: [
      entry({
        part: "core",
        code: "core.failed",
        did: "none",
        often: { today: 2, week: 2, month: 2 },
      }),
    ],
    unseen: 1,
    total: 1,
  },
  empty: { entries: [], unseen: 0, total: 0 },
};

/**
 * The story's log as a source, cleared in place, or refusing every request.
 */
function sourceOf(log: LogArgs["log"]): CrashLogSource {
  // A core that refuses answers a failed call as the bridge does: a BridgeError.
  const refuse = () => Promise.reject(new BridgeError("the core refused"));
  if (log === "refusing") return { read: refuse, clear: refuse };
  if (log === "stuck") return { read: () => Promise.resolve(LOGS.three), clear: refuse };
  let current = LOGS[log];
  return {
    read: () => Promise.resolve(current),
    clear: () => {
      current = { entries: [], unseen: 0, total: 0 };
      return Promise.resolve(current);
    },
  };
}

/**
 * The sources, one per log, kept across draws as the app keeps one per bridge.
 */
const SOURCES = new Map<string, CrashLogSource>();

/**
 * The story's view over its log.
 */
function View(props: LogArgs): ReactNode {
  const words = useCrashWords();
  const key = `${props.view}:${props.log}`;
  const log = SOURCES.get(key) ?? sourceOf(props.log);
  SOURCES.set(key, log);
  if (props.view === "screen") {
    return <CoreFailure message={STACK} onRetry={() => {}} version="0.8.0" log={log} />;
  }
  if (props.view === "reports") {
    return (
      <div className="max-w-2xl p-6">
        <CrashReports log={log} words={words} />
      </div>
    );
  }
  return (
    <CrashDetails
      words={words}
      facts={{ version: "0.8.0", when: "2026-10-30T23:41:00.000Z" }}
      log={log}
      onClose={() => {}}
      clipboard={{ writeText: () => Promise.resolve() }}
    />
  );
}

/**
 * The window: the app's minimal title bar over the story's view.
 */
const meta: StoryMeta<LogArgs> = {
  title: "App/Crash log",
  render: (args) => (
    <div className="nui-app nui-root h-screen">
      <StoryMinimalTitleBar />
      <View {...args} />
    </div>
  ),
  args: { view: "details", log: "three" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The page's text once it says `expected`, waited for a moment, since the log answers late.
 */
async function textWith(context: PlayContext<LogArgs>, expected: string): Promise<string> {
  const page = context.canvasElement.ownerDocument;
  for (let tries = 0; tries < 40; tries++) {
    const text = page.body.textContent ?? "";
    if (text.includes(expected)) return text;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return page.body.textContent ?? "";
}

/**
 * The page's button named `label`, by its text or its accessible name.
 */
function button(context: PlayContext<LogArgs>, label: string): HTMLButtonElement | undefined {
  return [...context.canvasElement.ownerDocument.querySelectorAll<HTMLButtonElement>("button")]
    .find((candidate) =>
      candidate.textContent?.trim() === label || candidate.getAttribute("aria-label") === label
    );
}

/**
 * Waits a moment for the page to draw what a click changed.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 100));
}

/**
 * Details with three crashes since the last seen: the newest first, "1 of 3", and Next and
 * Previous moving through them.
 */
export const DetailsSinceLastSeen: Story<LogArgs> = {
  name: "Details, three crashes since the last seen",
  play: async (context) => {
    const first = await textWith(context, "1 of 3");
    expectTrue(first.includes("1 of 3"), "the pager");
    expectTrue(first.includes("The core, which runs your boards"), "the newest first");
    expectTrue(first.includes("3rd time today"), "how often, from the log");
    expectTrue(first.includes("This keeps happening"), "the repeat card, from the log's counts");
    expectTrue(button(context, "Previous crash")?.disabled === true, "nothing before the newest");
    button(context, "Next crash")?.click();
    const second = await textWith(context, "2 of 3");
    expectTrue(second.includes("The vault worker, which saves your vault"), "the next crash");
    expectTrue(second.includes("2nd time today"), "with its own count");
    button(context, "Next crash")?.click();
    const third = await textWith(context, "3 of 3");
    expectTrue(third.includes("First time in 30 days"), "the oldest");
    expectTrue(button(context, "Next crash")?.disabled === true, "nothing after the oldest");
    button(context, "Previous crash")?.click();
    expectTrue((await textWith(context, "2 of 3")).includes("2 of 3"), "and back");
  },
};

/**
 * A log that refuses: Details shows what it was given, with no pager and no error.
 */
export const DetailsLogRefused: Story<LogArgs> = {
  name: "Details, the crash log refused",
  args: { log: "refusing" },
  play: async (context) => {
    await settle();
    const text = await textWith(context, "Notorious 0.8.0");
    expectTrue(text.includes("What happened"), "Details is drawn");
    expectTrue(text.includes("Notorious 0.8.0"), "with what it was given");
    expectTrue(!text.includes(" of 3"), "no pager");
    expectTrue(button(context, "Copy report") !== undefined, "Copy report still works");
  },
};

/**
 * The crash screen as the app wires it, once the log holds the core's failure: every check, and
 * the repeat card counted from the log.
 */
export const ScreenFromTheLog: Story<LogArgs> = {
  name: "Crash screen, the log holds the crash",
  args: { view: "screen", log: "core" },
  play: async (context) => {
    const text = await textWith(context, "The crash was handled");
    for (
      const check of ["Your work is saved", "The crash was handled", "A report is on this computer"]
    ) {
      expectTrue(text.includes(check), `the check "${check}"`);
    }
    expectTrue(text.includes("2 crashes today. Telling us helps us fix it."), "the repeat card");
    button(context, "Details")?.click();
    const details = await textWith(context, "What happened");
    expectTrue(details.includes("2nd time today"), "Details from the log");
    expectTrue(!details.includes(" of "), "one crash, no pager");
  },
};

/**
 * The crash screen with an empty log: only the save is checked off.
 */
export const ScreenEmptyLog: Story<LogArgs> = {
  name: "Crash screen, nothing in the log yet",
  args: { view: "screen", log: "empty" },
  play: async (context) => {
    await settle();
    const text = await textWith(context, "Your work is saved");
    expectTrue(text.includes("Your work is saved"), "the save is checked off");
    expectTrue(!text.includes("The crash was handled"), "nothing the log does not hold");
    expectTrue(text.includes("If this keeps happening, tell us on GitHub."), "the line");
  },
};

/**
 * Settings, About, Crash reports: the count, and Clear, which empties the log and says so.
 */
export const ReportsClear: Story<LogArgs> = {
  name: "Crash reports, Clear",
  args: { view: "reports", log: "three" },
  play: async (context) => {
    const before = await textWith(context, "7 on this computer");
    expectTrue(before.includes("Crash reports"), "the row");
    expectTrue(before.includes("7 on this computer"), "every report the log keeps");
    const clear = button(context, "Clear");
    expectTrue(clear !== undefined && !clear.disabled, "Clear is offered");
    clear?.click();
    const after = await textWith(context, "None on this computer");
    expectTrue(after.includes("None on this computer"), "the log is empty");
    expectTrue(after.includes("Crash reports cleared."), "said aloud");
    expectTrue(button(context, "Clear")?.disabled === true, "nothing left to clear");
  },
};

/**
 * Clear refused: the row says it did not happen, and nothing is lost.
 */
export const ReportsClearRefused: Story<LogArgs> = {
  name: "Crash reports, Clear refused",
  args: { view: "reports", log: "stuck" },
  play: async (context) => {
    await textWith(context, "7 on this computer");
    button(context, "Clear")?.click();
    const text = await textWith(context, "Couldn't clear the crash reports");
    expectTrue(text.includes("Couldn't clear the crash reports"), "the refusal");
    expectTrue(text.includes("7 on this computer"), "every report is still kept");
    expectTrue(!text.includes("Crash reports cleared."), "never said cleared");
  },
};

/**
 * A log that refuses to be read: the row draws, with nothing to clear.
 */
export const ReportsLogRefused: Story<LogArgs> = {
  name: "Crash reports, the log refused",
  args: { view: "reports", log: "refusing" },
  play: async (context) => {
    await settle();
    const text = await textWith(context, "Crash reports");
    expectTrue(text.includes("Crash reports"), "the row");
    expectTrue(button(context, "Clear")?.disabled === true, "no count, nothing to clear");
  },
};

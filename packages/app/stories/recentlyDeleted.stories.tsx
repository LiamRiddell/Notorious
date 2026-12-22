/**
 * @module
 * Recently deleted's rows (#1195): each Restore is named for what it brings back, is busy while
 * its restore runs so a second press sends nothing, and says a refused restore on its row. Each
 * story runs in light and dark with the accessibility check. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { RecentlyDeleted } from "../src/vaultHome/homeEntryMenu.tsx";
import { BridgeError } from "../src/bridge.ts";
import { WithMessages } from "../src/withMessages.tsx";
import type { Removal } from "../src/types.ts";

/**
 * How the story's restores end: put back, or refused as the core refuses one already restored.
 */
interface RecentlyDeletedArgs {
  readonly outcome: "restores" | "refuses";
}

const REMOVED: readonly Removal[] = [
  {
    id: "r1",
    removedAt: "2026-10-06T11:00:00.000Z",
    kind: "project",
    name: "Japan trip 2027",
    parent: null,
    boards: 3,
  },
  {
    id: "r2",
    removedAt: "2026-10-05T09:00:00.000Z",
    kind: "board",
    name: "Packing list",
    parent: null,
    boards: 1,
  },
];

/**
 * The restores the story was asked for, in order, and how to end the one running.
 */
const asked: string[] = [];
let settle: (() => void) | null = null;

/**
 * The list, with restores that wait until the play function ends them.
 */
function RecentlyDeletedStory(args: RecentlyDeletedArgs) {
  const restore = (removal: string) => {
    asked.push(removal);
    return new Promise<void>((resolve, reject) => {
      settle = args.outcome === "restores"
        ? resolve
        : () => reject(new BridgeError("This can no longer be restored"));
    });
  };
  return (
    <div className="p-6">
      <WithMessages slice="vault">
        <RecentlyDeleted removed={REMOVED} restore={restore} />
      </WithMessages>
    </div>
  );
}

const meta: StoryMeta<RecentlyDeletedArgs> = {
  title: "App/Home/Recently deleted",
  render: (args) => <RecentlyDeletedStory {...args} />,
  args: { outcome: "restores" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits, up to three seconds, until `ready` holds.
 */
async function waitUntil(ready: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 60; tries += 1) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expectTrue(false, what);
}

/**
 * The Restore buttons, by their accessible names.
 */
function restoreButtons(canvas: HTMLElement): Map<string, HTMLButtonElement> {
  const buttons = canvas.querySelectorAll<HTMLButtonElement>("button[aria-label^='Restore']");
  return new Map([...buttons].map((button) => [button.getAttribute("aria-label") ?? "", button]));
}

/**
 * Presses Restore on Japan trip twice while it runs, then ends the restore.
 */
async function pressTwiceThenSettle(canvas: HTMLElement): Promise<HTMLButtonElement | null> {
  await waitUntil(() => restoreButtons(canvas).size === 2, "both rows are drawn");
  const buttons = restoreButtons(canvas);
  expectEqual(
    [...buttons.keys()].join(" | "),
    "Restore Japan trip 2027 | Restore Packing list",
    "each Restore is named for what it brings back",
  );
  const japan = buttons.get("Restore Japan trip 2027") ?? null;
  if (japan === null) return null;
  asked.length = 0;
  japan.click();
  await waitUntil(() => japan.getAttribute("aria-busy") === "true", "Restore is busy");
  japan.click();
  expectEqual(asked.join(","), "r1", "a second press while it runs sends nothing");
  expectTrue(
    buttons.get("Restore Packing list")?.getAttribute("aria-busy") !== "true",
    "the other row is not busy",
  );
  settle?.();
  await waitUntil(() => japan.getAttribute("aria-busy") !== "true", "Restore is idle again");
  return japan;
}

export const Restores: Story<RecentlyDeletedArgs> = {
  name: "Each Restore is named, and busy while it runs",
  args: { outcome: "restores" },
  play: async (context: PlayContext<RecentlyDeletedArgs>) => {
    await pressTwiceThenSettle(context.canvasElement);
    expectTrue(
      context.canvasElement.querySelector("[role='alert']") === null,
      "nothing is refused",
    );
  },
};

export const Refused: Story<RecentlyDeletedArgs> = {
  name: "A refused restore is said on its row",
  args: { outcome: "refuses" },
  play: async (context: PlayContext<RecentlyDeletedArgs>) => {
    const japan = await pressTwiceThenSettle(context.canvasElement);
    const row = japan?.closest("li");
    await waitUntil(
      () => row?.querySelector("[role='alert']")?.textContent === "This could not be restored.",
      "the refusal is on Japan trip's row",
    );
  },
};

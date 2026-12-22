/**
 * @module
 * The button order rule (#1281, ADR-0328): the app's rows of buttons drawn left to right and in
 * the mirrored language, in light and dark like every story. Each play finds the row's primary
 * and checks it is the last of the row in the page's direction, on the right or, mirrored, on the
 * left, and that focus starts where it should: on Cancel in a confirmation, on the primary in the
 * welcome step. The preview's own check (storybook/harness/buttonOrder.ts) then reads every row
 * on the page. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import type { ReactNode } from "react";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import {
  buttonRows,
  isPrimaryVariant,
  type PlacedButton,
  rowOrderProblems,
} from "../../../storybook/harness/buttonOrder.ts";
import { CloseConfirm } from "../src/closeConfirm.tsx";
import { ReachDialog } from "../src/vaultHealth.tsx";
import { Onboarding } from "../src/onboarding.tsx";
import type { AppSnapshot, VaultHealth } from "../src/types.ts";

/**
 * Which row a story draws.
 */
interface RowArgs {
  readonly row: "close" | "reach" | "welcome";
}

const NOTHING = () => {};

/**
 * A vault that has moved: its dialog offers three ways on.
 */
const MOVED: VaultHealth = { saveProblem: null, diskFull: false, skipped: [], reach: "moved" };

/**
 * The first run, before any vault.
 */
const FIRST_RUN: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

/**
 * One of the rows.
 */
function RowStory(args: RowArgs): ReactNode {
  switch (args.row) {
    case "close":
      return (
        <CloseConfirm
          warning={{ title: "Close Notorious?", description: "Changes to My vault will be lost." }}
          onClose={NOTHING}
          onCancel={NOTHING}
        />
      );
    case "reach":
      return <ReachDialog health={MOVED} vault="My vault" onAction={NOTHING} />;
    default:
      return (
        <Onboarding
          app={FIRST_RUN}
          state={{ step: 1, board: null }}
          actions={{
            createVault: () => Promise.resolve(),
            openVault: () => Promise.resolve(),
            createProject: () => Promise.resolve(null),
            move: NOTHING,
            finish: NOTHING,
            setUpAgents: NOTHING,
          }}
        />
      );
  }
}

const meta: StoryMeta<RowArgs> = {
  title: "App/Button order",
  render: (args) => <RowStory {...args} />,
  args: { row: "close" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits, up to three seconds, until the page is written in `direction` and draws a row with a
 * primary and another button: the language is applied once the story has drawn.
 */
async function waitForRow(page: Document, direction: "ltr" | "rtl"): Promise<void> {
  for (let tries = 0; tries < 60; tries += 1) {
    const drawn = buttonRows(page).some((row) =>
      row.buttons.length >= 2 && row.buttons.some((button) => isPrimaryVariant(button.variant))
    );
    const written = page.documentElement.dir === "rtl" ? "rtl" : "ltr";
    if (written === direction && drawn) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expectTrue(false, `a row of buttons drawn ${direction}`);
}

/**
 * Waits, up to three seconds, until a button drawn `variant` has the keyboard. A dialog enters
 * over `duration-dialog` (250 ms, #1713) and the kit's Dialog moves the keyboard in as it
 * mounts, so a read made at the first frame sees the page body; the assertion that follows
 * still fails when focus settles anywhere else, or nowhere.
 */
async function waitForFocusStart(page: Document, variant: string): Promise<void> {
  for (let tries = 0; tries < 60; tries += 1) {
    if (page.activeElement?.getAttribute("data-variant") === variant) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * The center of a button across the page.
 */
function center(button: PlacedButton): number {
  return (button.left + button.right) / 2;
}

/**
 * Checks the row holding the primary ends on it in the page's direction, that the primary is
 * drawn `primary` (ink or destructive), and that focus starts on a button drawn `focused`: an
 * outlined Cancel in a confirmation, the primary itself elsewhere. Variants, not words, name the
 * buttons, since the mirrored language rewrites every word.
 */
async function primaryLast(
  context: PlayContext<RowArgs>,
  direction: "ltr" | "rtl",
  primary: string,
  focused: string,
): Promise<void> {
  const page = context.canvasElement.ownerDocument;
  await waitForRow(page, direction);
  const row = buttonRows(page).find((each) =>
    each.buttons.length >= 2 && each.buttons.some((button) => isPrimaryVariant(button.variant))
  );
  expectTrue(row !== undefined, "a row holding a primary");
  expectEqual(row?.direction, direction, "the row's direction");
  const problems = rowOrderProblems(row ?? { direction, buttons: [] });
  expectEqual(problems.join("; "), "", "the row's breaks of the rule");
  const centers = (row?.buttons ?? []).map(center);
  const ends = direction === "rtl" ? Math.min(...centers) : Math.max(...centers);
  const last = row?.buttons.find((button) => center(button) === ends);
  expectEqual(last?.variant, primary, "the last button in the page's direction");
  await waitForFocusStart(page, focused);
  expectEqual(page.activeElement?.getAttribute("data-variant"), focused, "where focus starts");
}

/**
 * A story of one row in one direction.
 */
function inDirection(
  row: RowArgs["row"],
  direction: "ltr" | "rtl",
  primary: string,
  focused: string,
): Story<RowArgs> {
  return {
    args: { row },
    globals: { language: direction === "rtl" ? "ar-XB" : "en" },
    play: (context) => primaryLast(context, direction, primary, focused),
  };
}

export const CloseConfirmation = inDirection("close", "ltr", "destructive", "outline");
export const VaultMoved = inDirection("reach", "ltr", "default", "default");
export const Welcome = inDirection("welcome", "ltr", "default", "default");

/**
 * @module
 * The screen of a board being made (#2053), run in both themes like every story: the board's empty
 * canvas at once, busy and named for assistive technology, with no spinner. Story files import the
 * harness and the part they show.
 */
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { PendingBoardScreen } from "../src/pendingBoard.tsx";

/**
 * What a story is given: the new board's name.
 */
interface PendingArgs {
  readonly name: string;
}

const meta: StoryMeta<PendingArgs> = {
  title: "App/PendingBoard",
  render: (args) => (
    <div className="nui-app nui-root" style={{ width: 640, height: 400 }}>
      <PendingBoardScreen name={args.name} />
    </div>
  ),
  args: { name: "Untitled board" },
};

export default meta;

/**
 * The empty canvas, busy, named, with no spinner.
 */
export const Opening: Story<PendingArgs> = {
  name: "A new board's canvas while it is made",
  play: (context) => {
    const screen = context.canvasElement.querySelector<HTMLElement>("[data-pending-board]");
    expectTrue(screen?.getAttribute("aria-busy") === "true", "it is busy");
    expectTrue(screen?.getAttribute("aria-label")?.includes("Untitled board") === true, "named");
    expectTrue(context.canvasElement.querySelector("[role='progressbar']") === null, "no spinner");
    return Promise.resolve();
  },
};

/**
 * A name of script-shaped text is a name.
 */
export const HostileName: Story<PendingArgs> = {
  name: "A script-shaped board name is text",
  args: { name: "<img src=x onerror=alert(1)>" },
  play: (context) => {
    expectTrue(context.canvasElement.querySelector("img") === null, "no element made from it");
    return Promise.resolve();
  },
};

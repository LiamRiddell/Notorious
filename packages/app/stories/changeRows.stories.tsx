/**
 * @module
 * Change rows (`Nui.ChangeRow`, #4328) in the app's own list and under its one tooltip, in both
 * themes: the arrow keys walk them, and a long name is cut on its row and read whole. Each story is
 * the ticket's scenario of the same name.
 */
import { Nui } from "@notorious/ui/kit";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { DocumentTooltips } from "../src/documentTooltips.tsx";
import { VirtualRows } from "../src/virtualRows.tsx";

/**
 * What a story shows: the names of the changed blocks.
 */
interface ChangeRowsArgs {
  readonly names: readonly string[];
}

/**
 * Ten blocks of a trip's board.
 */
const TEN_NAMES = [
  "Book flights",
  "Hotel near the station",
  "Pack the chargers",
  "Compare rail passes",
  "Museum tickets",
  "Dinner on Friday",
  "Travel insurance",
  "Airport transfer",
  "Budget",
  "Ideas for Sunday",
];

/**
 * A first line of exactly 300 characters.
 */
const LONG_NAME =
  "Ask the hotel whether the late arrival on Friday night costs anything extra, and if it does, find out what the other two places near the station charge for the same nights. "
    .repeat(2).slice(0, 299) + ".";

/**
 * A row's height before it is measured.
 */
const ROW_HEIGHT = 76;

/**
 * A row's key is its block's name, which is unique here.
 */
const keyOf = (name: string): string => name;
const estimate = (): number => ROW_HEIGHT;

const meta: StoryMeta<ChangeRowsArgs> = {
  title: "App/Change rows",
  render: ({ names }) => (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Change rows</h1>
      <div style={{ width: "var(--sidebar-width)", background: "var(--card)" }}>
        <VirtualRows
          rows={names}
          keyOf={keyOf}
          estimate={estimate}
          label="Changes"
          name="changes"
          render={(name) => (
            <Nui.ChangeRow
              name={name}
              writer={{ name: "Research", tone: "violet", icon: "bot" }}
              did="Changed"
              time="02:14"
              undo={{ label: "Undo", onClick: () => {} }}
              onClick={() => {}}
            />
          )}
        />
      </div>
      <DocumentTooltips />
    </div>
  ),
  args: { names: TEN_NAMES },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The rows' own buttons, in order.
 */
function rowButtons(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(".nui-list-row__hit")];
}

/**
 * Presses `key` on the part that has the keyboard.
 */
function press(key: string): void {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

export const ArrowKeys: Story<ChangeRowsArgs> = {
  name: "Arrow keys walk the rows",
  play: async (context: PlayContext<ChangeRowsArgs>) => {
    const root = context.canvasElement;
    await waitUntil(() => rowButtons(root).length === TEN_NAMES.length, "the ten rows");
    const [first, second, third] = rowButtons(root);
    first?.focus({ focusVisible: true });
    press("ArrowDown");
    await waitUntil(() => document.activeElement === second, "the second row to have focus");
    press("ArrowDown");
    await waitUntil(() => document.activeElement === third, "the third row to have focus");
    expectTrue(third?.textContent?.includes("Pack the chargers") === true, "it is the third row");
  },
};

export const LongName: Story<ChangeRowsArgs> = {
  name: "A long name does not break the row",
  args: { names: [LONG_NAME] },
  play: async (context: PlayContext<ChangeRowsArgs>) => {
    const root = context.canvasElement;
    expectEqual(LONG_NAME.length, 300, "the characters of the name");
    await waitUntil(() => rowButtons(root).length === 1, "the row");
    const row = expectDefined(rowButtons(root)[0], "the row");
    const name = expectDefined(
      row.querySelector<HTMLElement>(".nui-change-row__name") ?? undefined,
      "its name",
    );
    expectTrue(name.scrollHeight > name.clientHeight, "the name is cut");
    // A clamp of lines draws an ellipsis after the last of them.
    expectEqual(getComputedStyle(name).webkitLineClamp, "3", "the lines it is cut to");
    const list = expectDefined(row.closest<HTMLElement>(".nui-list-row") ?? undefined, "the row");
    expectTrue(list.scrollWidth <= list.clientWidth + 1, "nothing leaves the row");
    await waitUntil(() => {
      const tips = [...document.querySelectorAll('[role="tooltip"]')];
      if (tips.length === 0) {
        // The tooltips may start listening after the row is drawn, and miss the first focus.
        row.blur();
        row.focus({ focusVisible: true });
      }
      return tips.some((tip) => tip.textContent?.includes(LONG_NAME) === true);
    }, "the tooltip to say the whole name");
  },
};

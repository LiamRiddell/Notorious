/**
 * @module
 * Go back in the title bar (#1253), in both themes: after a link was followed within the board the
 * control names Last view, and pressing it runs Go back once.
 */
import { useState } from "react";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { BoardIslandBox } from "../src/boardIsland.tsx";

/**
 * The title bar with Go back drawn after a link was followed within the board: it names the
 * previous view, and pressing it goes back.
 */
function GoBackBar() {
  const [pressed, setPressed] = useState(0);
  return (
    <div data-presses={pressed}>
      <div className="relative h-16">
        <div className="absolute start-2 top-2">
          <BoardIslandBox
            state={{
              board: { id: "1@1", name: "Trip budget", project: "Japan" },
              vault: "My vault",
              working: false,
              renaming: false,
              menu: { open: false, items: [] },
              back: {
                label: "Last view",
                onBack: () => setPressed((count) => count + 1),
              },
              actions: {
                goTo: () => {},
                go: () => {},
                boardMenu: () => {},
                boardCommand: () => {},
                commitRename: () => {},
                cancelRename: () => {},
              },
            }}
          />
        </div>
      </div>
    </div>
  );
}

/**
 * The title bar on a board, with Go back.
 */
const meta: StoryMeta<Record<string, never>> = {
  title: "App/Go back",
  render: () => <GoBackBar />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Go back in the title bar: named Last view, pressed once.
 */
export const GoBackControl: Story<Record<string, never>> = {
  name: "Go back in the title bar",
  play: async () => {
    const button = [...document.querySelectorAll("button")].find((one) =>
      (one.getAttribute("aria-label") ?? one.textContent ?? "").includes(
        "Back to Last view",
      )
    );
    expectTrue(button !== undefined, "the Go back button, named Last view");
    button?.click();
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    expectEqual(
      document.querySelector("[data-presses]")?.getAttribute("data-presses"),
      "1",
      "pressed once",
    );
  },
};

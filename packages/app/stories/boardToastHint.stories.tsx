/**
 * @module
 * The toast after deleting a frame (#4002), in both themes: its first sentence is the title and
 * the hint that Ctrl+Backspace removes only the frame is its own text under it, read in full and
 * not cut by the title's two-line limit.
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import { BoardToast } from "../src/boardScreen/boardScreenChrome.tsx";
import { removalMessage } from "../src/frameRemoval.ts";

const NOTHING = () => {};

const meta: StoryMeta<Record<string, never>> = {
  title: "App/BoardToastHint",
  render: () => (
    <div className="nui-app nui-root" style={{ height: "100vh" }}>
      <BoardToast
        message={removalMessage({
          calls: [],
          removed: new Set<string>(),
          frames: 1,
          inside: 2,
          kept: 0,
        }) ?? ""}
        messageAction={{ label: "Undo", run: NOTHING }}
        notice={null}
        refusal={null}
        undo={0}
        onUndo={NOTHING}
      />
    </div>
  ),
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The toast shows its title and its hint, each read whole.
 */
export const FrameDeletedWithItsHint: Story<Record<string, never>> = {
  name: "Deleting a frame says what went and how to remove only the frame",
  play: async (context: PlayContext<Record<string, never>>) => {
    await new Promise((resolve) => setTimeout(resolve, 400));
    const page = context.canvasElement.ownerDocument;
    const toast = expectDefined(
      page.querySelector<HTMLElement>(".nui-toast") ?? undefined,
      "toast",
    );
    const words = toast.textContent ?? "";
    expectTrue(words.includes("Deleted frame and 2 items."), "the title");
    expectTrue(words.includes("Ctrl+Backspace removes only the frame"), "the hint");
    const hint = expectDefined(
      page.querySelector<HTMLElement>(".nui-toast__description") ?? undefined,
      "the hint as its own text",
    );
    expectTrue(hint.scrollHeight <= hint.clientHeight + 1, "the hint is not cut");
  },
};

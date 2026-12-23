/**
 * @module
 * The notice after a crash on the welcome screens (#3971), in both themes: the toast stands above
 * "Open an existing vault" and "Get started" instead of over them, and says only that Notorious
 * closed unexpectedly, because with no vault there is no work to say was saved.
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import { CrashNotice } from "../src/crashNotice.tsx";
import { Onboarding } from "../src/onboarding.tsx";
import type { AppSnapshot } from "../src/types.ts";

const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

const NOTHING = () => {};

const meta: StoryMeta<Record<string, never>> = {
  title: "App/CrashNoticeOnWelcome",
  render: () => (
    <div className="nui-app nui-root" style={{ height: "100vh" }}>
      <Onboarding
        app={APP}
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
      <CrashNotice
        crash={{ startedAt: "2026-10-06T09:00:00.000Z" }}
        version="0.3.0"
        hasVault={false}
      />
    </div>
  ),
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits for the toast to be drawn and for the stack to rise over what it would have covered.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 500));
}

/**
 * Whether two rectangles share any area.
 */
function overlap(first: DOMRect, second: DOMRect): boolean {
  return first.left < second.right && first.right > second.left && first.top < second.bottom &&
    first.bottom > second.top;
}

/**
 * The toast after a crash, on the welcome step: it covers no button and claims no saved work.
 */
export const OnTheWelcomeStep: Story<Record<string, never>> = {
  name: "A crash toast stands above the welcome buttons",
  play: async (context: PlayContext<Record<string, never>>) => {
    await settle();
    const page = context.canvasElement.ownerDocument;
    const toast = expectDefined(
      page.querySelector<HTMLElement>(".nui-toast") ?? undefined,
      "the crash toast",
    );
    const words = toast.textContent ?? "";
    expectTrue(words.includes("Notorious closed unexpectedly."), "it says what happened");
    expectTrue(!words.includes("saved"), "it does not claim saved work before there is a vault");
    const box = toast.getBoundingClientRect();
    for (const button of page.querySelectorAll<HTMLElement>("main button")) {
      expectTrue(
        !overlap(box, button.getBoundingClientRect()),
        `the toast covers "${button.textContent ?? ""}"`,
      );
    }
  },
};

/**
 * @module
 * Going back in onboarding keeps what was typed (#4006), in both themes: the vault's name and
 * location typed on the second step are still there after Back and Get started. The story keeps
 * the step as the app does, so Back and Get started move between the real steps.
 */
import { useState } from "react";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectDefined, expectEqual } from "../../../storybook/harness/assertions.ts";
import { Onboarding, type OnboardingState } from "../src/onboarding.tsx";
import type { AppSnapshot } from "../src/types.ts";

const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

const NOTHING = () => {};

/**
 * Onboarding with its step kept as the app keeps it: `move` changes the step shown.
 */
function Walk(): React.ReactNode {
  const [state, setState] = useState<OnboardingState>({ step: 1, board: null });
  return (
    <div className="nui-app nui-root" style={{ height: "100vh" }}>
      <Onboarding
        app={APP}
        state={state}
        actions={{
          createVault: () => Promise.resolve(),
          openVault: () => Promise.resolve(),
          createProject: () => Promise.resolve(null),
          move: setState,
          finish: NOTHING,
          setUpAgents: NOTHING,
        }}
      />
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "App/OnboardingBack",
  render: () => <Walk />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits for the page to draw what a press changed.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 150));
}

/**
 * Presses the button on the page whose text is `label`.
 */
async function press(page: Document, label: string): Promise<void> {
  const button = [...page.querySelectorAll<HTMLButtonElement>("button")].find((one) =>
    (one.textContent ?? "").trim().startsWith(label)
  );
  expectDefined(button, `the ${label} button`).click();
  await settle();
}

/**
 * Types `text` into the input `id` the way a person does: through the input event.
 */
async function type(page: Document, id: string, text: string): Promise<void> {
  const input = expectDefined(
    page.querySelector<HTMLInputElement>(id) ?? undefined,
    `the field ${id}`,
  );
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await settle();
}

/**
 * The name and the location typed on the vault step are there again after Back and Get started.
 */
export const BackKeepsWhatWasTyped: Story<Record<string, never>> = {
  name: "Back keeps the vault name and location that were typed",
  play: async (context: PlayContext<Record<string, never>>) => {
    await settle();
    const page = context.canvasElement.ownerDocument;
    await press(page, "Get started");
    await type(page, "#onboard-vault-name", "Plans");
    await type(page, "#onboard-vault-location", "D:\\Work");
    await press(page, "Back");
    await press(page, "Get started");
    const name = expectDefined(
      page.querySelector<HTMLInputElement>("#onboard-vault-name") ?? undefined,
      "name",
    );
    const where = expectDefined(
      page.querySelector<HTMLInputElement>("#onboard-vault-location") ?? undefined,
      "location",
    );
    expectEqual(name.value, "Plans", "the name is kept");
    expectEqual(where.value, "D:\\Work", "the location is kept");
  },
};

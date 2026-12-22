/**
 * @module
 * Onboarding's step 3, the first project (#1197), run in both themes: the name keeps to the
 * 120 characters S-PROJECT-NEW and Home allow, and the name sent to the core is trimmed.
 */
import { expectDefined, expectEqual } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { ReactNode } from "react";
import { Onboarding } from "../src/onboarding.tsx";
import { MAX_PROJECT_NAME } from "../src/vaultHome/nameDialog.tsx";
import type { AppSnapshot } from "../src/types.ts";

/**
 * The names step 3 asked the core to make, in order.
 */
const SENT: string[] = [];

/**
 * A vault made in step 2, with nothing in it yet.
 */
const APP: AppSnapshot = {
  vault: {
    id: "01JB8Q00000000000000000VLT",
    name: "My vault",
    path: "C:\\Users\\Sam\\Documents\\Notorious\\My vault",
  },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

/**
 * A story's arguments: none.
 */
type ProjectStepArgs = Record<string, never>;

/**
 * Step 3, which records each name it sends.
 */
function ProjectStepStory(): ReactNode {
  return (
    <Onboarding
      app={APP}
      state={{ step: 3, board: null }}
      actions={{
        createVault: () => Promise.resolve(),
        openVault: () => Promise.resolve(),
        createProject: (name) => {
          SENT.push(name);
          return Promise.resolve(null);
        },
        move: () => {},
        finish: () => {},
        setUpAgents: () => {},
      }}
    />
  );
}

/**
 * The step on its own, full screen.
 */
const meta: StoryMeta<ProjectStepArgs> = {
  title: "App/Onboarding project",
  render: () => <ProjectStepStory />,
  args: {},
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Types `text` into the name field as a person's keys would, so the field's limit applies.
 */
function typeName(field: HTMLInputElement, text: string): void {
  field.focus();
  field.select();
  field.ownerDocument.execCommand("insertText", false, text);
}

/**
 * Waits for React to draw what the last event changed.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

/**
 * Typing 121 characters keeps 120; a name with spaces at its ends is sent trimmed.
 */
export const NameFitsHome: Story<ProjectStepArgs> = {
  name: "Onboarding, the first project's name fits Home's limit",
  play: async (context: PlayContext<ProjectStepArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const field = expectDefined(
      page.querySelector<HTMLInputElement>("#onboard-project") ?? undefined,
      "the project name field",
    );
    expectEqual(field.maxLength, MAX_PROJECT_NAME, "the field's limit");
    typeName(field, "x".repeat(MAX_PROJECT_NAME + 1));
    await settle();
    expectEqual(field.value.length, MAX_PROJECT_NAME, "the characters kept");
    typeName(field, "  Japan trip 2027  ");
    await settle();
    SENT.length = 0;
    const next = expectDefined(
      [...page.querySelectorAll<HTMLButtonElement>("button")].find(
        (button) => button.textContent?.trim() === "Continue",
      ),
      "Continue",
    );
    next.click();
    await settle();
    expectEqual(SENT.join("|"), "Japan trip 2027", "the name sent");
  },
};

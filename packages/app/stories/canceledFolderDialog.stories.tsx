/**
 * @module
 * The welcome screen after the folder dialog was canceled (#4019), in both themes
 * (storybook/scripts/interactionTests.ts runs every story in the light and the dark theme): a
 * person types a folder path, presses Open vault, and the core answers that the folder was not
 * chosen in its dialog. The line beside the field says what to do next, to press Browse and choose
 * the folder, rather than repeating the core's own sentence. Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import type { ReactNode } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { BridgeError } from "../src/bridge.ts";
import type { AppSnapshot } from "../src/types.ts";
import { FolderChooserContext } from "../src/folderField.tsx";
import { Welcome } from "../src/welcome.tsx";

/**
 * What a story draws: nothing varies.
 */
interface CanceledArgs {
  readonly screen: "welcome";
}

const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};

/**
 * The actions of a core whose dialog was canceled: opening a typed path is refused the way the
 * core refuses it.
 */
const ACTIONS = {
  createVault: () => Promise.resolve(),
  openVault: () =>
    Promise.reject(new BridgeError("Choose the folder in the dialog to use it", "not_chosen")),
  forgetVault: () => Promise.resolve(),
  refresh: () => Promise.resolve(),
};

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<CanceledArgs> = {
  title: "App/Canceled folder dialog",
  render: (): ReactNode => (
    <div className="nui-app nui-root" style={{ height: "100vh" }}>
      <FolderChooserContext.Provider value={() => Promise.resolve(null)}>
        <Welcome app={APP} actions={ACTIONS} />
      </FolderChooserContext.Provider>
    </div>
  ),
  args: { screen: "welcome" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The pause React needs to draw what an event changed.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 120));
}

/**
 * Types into a field the way a person does, so the form hears it.
 */
function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The page's buttons whose text is `label`.
 */
function buttonsNamed(context: PlayContext<CanceledArgs>, label: string): HTMLButtonElement[] {
  return [...context.canvasElement.ownerDocument.querySelectorAll("button")]
    .filter((button) => button.textContent === label);
}

/**
 * A typed path the core refuses as not chosen shows words that name Browse, and not the core's
 * own sentence.
 */
export const TypedPathNotChosen: Story<CanceledArgs> = {
  name: "Open a vault: a typed path after a canceled dialog says to press Browse",
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    buttonsNamed(context, "Open an existing vault")[0]?.click();
    await settle();
    const field = page.querySelector<HTMLInputElement>("#vault-folder");
    expectTrue(field !== null, "the folder field is there");
    if (field === null) return;
    typeInto(field, "C:\\Users\\Sam\\Documents\\Plans");
    await settle();
    buttonsNamed(context, "Open vault").at(-1)?.click();
    await settle();
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("Press Browse, choose the folder, then try again"), "says what to do");
    expectTrue(!text.includes("Choose the folder in the dialog to use it"), "not the core's line");
  },
};

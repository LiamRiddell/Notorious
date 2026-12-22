/**
 * @module
 * Encrypted vaults on the core's screens (#1484, ADR-0340), in both themes
 * (storybook/scripts/interactionTests.ts runs every story in the light and the dark theme): the
 * create form's choice, off until chosen; the locked vault's row with its key dialog, a key of the
 * wrong shape refused before the core is asked, a wrong key refused by name with the field emptied.
 * They stay the core's whether or not the encryption plugin is composed (ADR-0398); Settings, Vault,
 * Encryption is the plugin's (`App/Vault encryption`). Story files import only the harness
 * (tools/boundaries.ts, ADR-0020).
 */
import type { ReactNode } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { NewVault, UnlockVault, Welcome } from "../src/welcome.tsx";
import type { AppSnapshot, VaultRecord } from "../src/types.ts";

/**
 * What a story draws.
 */
interface EncryptionArgs {
  readonly screen: "create" | "locked" | "unlock" | "unlockRefused";
}

/**
 * The vault key the stories show and type.
 */
const KEY = "Q2xvdWRGb2xkZXJLZXktMDEyMzQ1Njc4OWFiY2RlZmd";

/**
 * A key of the right shape that is not the vault's.
 */
const WRONG_KEY = "d3JvbmdLZXktMDEyMzQ1Njc4OWFiY2RlZmdoaWprbG0";

const LOCKED: VaultRecord = {
  id: "01JB8Q00000000000000000VLT",
  path: "C:\\Users\\Sam\\Documents\\Notorious\\Secret",
  name: "Secret",
  lastOpened: "2026-11-05T12:00:00Z",
  status: "locked",
};
const OPEN: VaultRecord = {
  id: "01JB8Q00000000000000000VL2",
  path: "C:\\Users\\Sam\\Documents\\Notorious\\Plans",
  name: "Plans",
  lastOpened: "2026-11-04T12:00:00Z",
  status: null,
};
const APP: AppSnapshot = {
  vault: null,
  entries: [],
  recent: [OPEN, LOCKED],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
};
const WELCOME_ACTIONS = {
  createVault: () => Promise.resolve(),
  openVault: () => Promise.resolve(),
  forgetVault: () => Promise.resolve(),
  refresh: () => Promise.resolve(),
};

/**
 * The unlock dialog over a core that refuses every key, or opens on `KEY`.
 */
function Unlocking(props: { readonly accept: boolean }): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ height: "100vh" }}>
      <UnlockVault
        name="Secret"
        onUnlock={(key) =>
          props.accept && key === KEY ? Promise.resolve() : Promise.reject(
            new Error(
              "Your files are safe and unchanged. The key this device holds does not open this vault.",
            ),
          )}
        onClose={() => {}}
      />
    </div>
  );
}

/**
 * Draws a story's screen.
 */
function EncryptionStory(props: EncryptionArgs): ReactNode {
  switch (props.screen) {
    case "locked":
      return (
        <div className="nui-app nui-root" style={{ height: "100vh" }}>
          <Welcome
            app={APP}
            actions={{ ...WELCOME_ACTIONS, unlockVault: () => Promise.resolve() }}
          />
        </div>
      );
    case "unlock":
      return <Unlocking accept />;
    case "unlockRefused":
      return <Unlocking accept={false} />;
    default:
      return (
        <div className="nui-app nui-root" style={{ height: "100vh" }}>
          <NewVault
            location={APP.defaultLocation}
            onCreate={() => Promise.resolve()}
            onClose={() => {}}
          />
        </div>
      );
  }
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<EncryptionArgs> = {
  title: "App/Encrypted vaults",
  render: (args) => <EncryptionStory {...args} />,
  args: { screen: "create" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The whole page's text, dialogs included, which draw outside the story's element.
 */
function pageText(context: PlayContext<EncryptionArgs>): string {
  return context.canvasElement.ownerDocument.body.textContent ?? "";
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
 * The pause React needs to draw what an event changed.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 80));
}

/**
 * The page's buttons whose text is `label`.
 */
function buttonsNamed(context: PlayContext<EncryptionArgs>, label: string): HTMLButtonElement[] {
  return [...context.canvasElement.ownerDocument.querySelectorAll("button")]
    .filter((button) => button.textContent === label);
}

/**
 * The create form's choice is off until chosen, and says what it does and does not protect.
 */
export const CreateChoice: Story<EncryptionArgs> = {
  name: "New vault: Encrypt this vault, off until chosen",
  args: { screen: "create" },
  play: async (context) => {
    const page = pageText(context);
    expectTrue(page.includes("Encrypt this vault"), "the choice");
    expectTrue(page.includes("does not protect what a running Notorious shows"), "its limit");
    const box = context.canvasElement.ownerDocument.querySelector("[role='checkbox']");
    expectTrue(box?.getAttribute("aria-checked") === "false", "off by default");
    if (box instanceof HTMLElement) box.click();
    await settle();
    expectTrue(box?.getAttribute("aria-checked") === "true", "on once chosen");
  },
};

/**
 * A locked vault shows as locked with its files safe, and the one way forward is the key.
 */
export const LockedVaultRow: Story<EncryptionArgs> = {
  name: "Launcher: a locked vault offers the key",
  args: { screen: "locked" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("Locked."), "it says locked");
    expectTrue(page.includes("Your files are safe and unchanged."), "the files are safe");
    expectTrue(buttonsNamed(context, "Unlock with a key").length === 1, "the one way forward");
    return Promise.resolve();
  },
};

/**
 * Unlock with a key opens the dialog that takes it.
 */
export const LockedOpensKeyDialog: Story<EncryptionArgs> = {
  name: "Launcher: Unlock with a key asks for the key",
  args: { screen: "locked" },
  play: async (context) => {
    buttonsNamed(context, "Unlock with a key")[0]?.click();
    await settle();
    expectTrue(pageText(context).includes("Unlock Secret"), "the key dialog opens");
    const field = context.canvasElement.ownerDocument.querySelector<HTMLInputElement>(
      "#vault-unlock-key",
    );
    expectTrue(field?.type === "password", "the key is hidden as typed");
  },
};

/**
 * A key of the wrong shape is refused before the core is asked, in the dialog, keeping what was
 * typed.
 */
export const KeyOfWrongShape: Story<EncryptionArgs> = {
  name: "Unlock: a key of the wrong shape is refused first",
  args: { screen: "unlock" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const field = page.querySelector<HTMLInputElement>("#vault-unlock-key");
    expectTrue(field?.type === "password", "the key is hidden as typed");
    if (field === null) return;
    typeInto(field, "not-a-key");
    await settle();
    buttonsNamed(context, "Unlock").at(-1)?.click();
    await settle();
    expectTrue(pageText(context).includes("A vault key is 43 letters"), "the reason");
    expectTrue(field.value === "not-a-key", "what was typed is kept");
  },
};

/**
 * A wrong key is refused by name with the files safe, and the field is emptied so the key is on
 * the page nowhere.
 */
export const WrongKeyRefused: Story<EncryptionArgs> = {
  name: "Unlock: a wrong key is refused by name",
  args: { screen: "unlockRefused" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const field = page.querySelector<HTMLInputElement>("#vault-unlock-key");
    if (field === null) return;
    typeInto(field, WRONG_KEY);
    await settle();
    buttonsNamed(context, "Unlock").at(-1)?.click();
    await settle();
    expectTrue(pageText(context).includes("does not open this vault"), "refused by name");
    expectTrue(pageText(context).includes("Your files are safe and unchanged."), "files safe");
    expectTrue(field.value === "", "the wrong key is dropped");
    expectTrue(!page.documentElement.outerHTML.includes(WRONG_KEY), "and is on the page nowhere");
  },
};

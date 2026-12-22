/**
 * @module
 * Settings, Vault, Encryption (#1484, ADR-0340), the encryption plugin's (ADR-0398), in both themes
 * (storybook/scripts/interactionTests.ts runs every story in the light and the dark theme): plain
 * with the confirmation that says the work is safe first, sealing under way with its progress,
 * stopped with Carry on, sealed with the key to copy, a vault that syncs, and a refusal of the key
 * store. The create form and the locked vault are the core's (`App/Encrypted vaults`). Story files
 * import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { type ReactNode, useState } from "react";
import type { EncryptionView } from "@notorious/protocol";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { VaultEncryption, VaultKeyShown } from "../src/vaultEncryption.tsx";

/**
 * What a story draws.
 */
interface EncryptionArgs {
  readonly screen:
    | "plain"
    | "converting"
    | "stopped"
    | "encrypted"
    | "syncs"
    | "keyStoreRefused"
    | "key";
}

/**
 * The vault key the stories show.
 */
const KEY = "Q2xvdWRGb2xkZXJLZXktMDEyMzQ1Njc4OWFiY2RlZmd";

/**
 * The encryption of each state.
 */
const VIEWS = {
  plain: { state: "plain", done: 0, total: 0, running: false, failed: false },
  converting: { state: "converting", done: 4_200, total: 12_000, running: true, failed: false },
  stopped: { state: "converting", done: 4_200, total: 12_000, running: false, failed: true },
  encrypted: { state: "encrypted", done: 0, total: 0, running: false, failed: false },
} as const satisfies Record<string, EncryptionView>;

/**
 * Settings, Vault, Encryption over a view of its own, so Encrypt and Carry on change what it draws.
 */
function Section(
  props: {
    readonly start: EncryptionView;
    readonly syncs?: boolean;
    readonly refuse?: string;
  },
): ReactNode {
  const [view, setView] = useState<EncryptionView>(props.start);
  return (
    <div className="nui-app nui-root" style={{ padding: 24 }}>
      <VaultEncryption
        encryption={view}
        vault="My vault"
        syncs={props.syncs === true}
        actions={{
          encrypt: () => {
            if (props.refuse !== undefined) return Promise.reject(new Error(props.refuse));
            setView(VIEWS.converting);
            return Promise.resolve();
          },
          showKey: () => Promise.resolve(KEY),
        }}
      />
    </div>
  );
}

/**
 * Draws a story's screen.
 */
function EncryptionStory(props: EncryptionArgs): ReactNode {
  switch (props.screen) {
    case "converting":
      return <Section start={VIEWS.converting} />;
    case "stopped":
      return <Section start={VIEWS.stopped} />;
    case "encrypted":
      return <Section start={VIEWS.encrypted} />;
    case "syncs":
      return <Section start={VIEWS.plain} syncs />;
    case "keyStoreRefused":
      return (
        <Section
          start={VIEWS.plain}
          refuse="Nothing was changed, because Notorious cannot reach Windows Credential Manager, where an encrypted vault's key is kept."
        />
      );
    case "key":
      return (
        <div className="nui-app nui-root" style={{ height: "100vh" }}>
          <VaultKeyShown vault="My vault" vaultKey={KEY} onClose={() => {}} />
        </div>
      );
    default:
      return <Section start={VIEWS.plain} />;
  }
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<EncryptionArgs> = {
  title: "App/Vault encryption",
  render: (args) => <EncryptionStory {...args} />,
  args: { screen: "plain" },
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
 * A plain vault: Encrypt asks first, saying the work is safe, and what it does and does not do.
 */
export const EncryptAsksFirst: Story<EncryptionArgs> = {
  name: "Encryption: a plain vault asks first, saying the work is safe",
  args: { screen: "plain" },
  play: async (context) => {
    expectTrue(pageText(context).includes("This vault's files are plain on this disk."), "plain");
    buttonsNamed(context, "Encrypt this vault")[0]?.click();
    await settle();
    const page = pageText(context);
    expectTrue(page.includes("Encrypt My vault?"), "it names the vault");
    expectTrue(page.includes("Your work is safe."), "it says first that the work is safe");
    expectTrue(page.includes("only then is the plain copy removed"), "how it is done");
    expectTrue(page.includes("Without it nobody can read the vault"), "what the key is for");
  },
};

/**
 * Encrypt, once asked, starts sealing and the section shows it running.
 */
export const EncryptStarts: Story<EncryptionArgs> = {
  name: "Encryption: Encrypt starts sealing",
  args: { screen: "plain" },
  play: async (context) => {
    buttonsNamed(context, "Encrypt this vault")[0]?.click();
    await settle();
    buttonsNamed(context, "Encrypt").at(-1)?.click();
    await settle();
    expectTrue(pageText(context).includes("Encrypting. Your work is safe"), "sealing runs");
    expectTrue(buttonsNamed(context, "Encrypt this vault").length === 0, "nothing to start");
  },
};

/**
 * Sealing under way: the progress as files done of files in all, and the assurance.
 */
export const SealingProgress: Story<EncryptionArgs> = {
  name: "Encryption: sealing shows its progress",
  args: { screen: "converting" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("Encrypting. Your work is safe"), "the assurance");
    expectTrue(
      page.includes("4200 of 12000 files") || page.includes("4,200 of 12,000 files"),
      "the count",
    );
    expectTrue(
      context.canvasElement.querySelector("[role='progressbar']") !== null,
      "a progress bar",
    );
    return Promise.resolve();
  },
};

/**
 * A run that stopped: the work is safe, the vault opens, and Carry on starts it again.
 */
export const SealingStopped: Story<EncryptionArgs> = {
  name: "Encryption: stopped, work safe, Carry on",
  args: { screen: "stopped" },
  play: async (context) => {
    expectTrue(pageText(context).includes("Encrypting stopped. Your work is safe"), "safe");
    buttonsNamed(context, "Carry on")[0]?.click();
    await settle();
    expectTrue(pageText(context).includes("Encrypting. Your work is safe"), "it carries on");
  },
};

/**
 * A sealed vault: the state, and Show the key opens the key to copy.
 */
export const SealedShowsKey: Story<EncryptionArgs> = {
  name: "Encryption: sealed, Show the key",
  args: { screen: "encrypted" },
  play: async (context) => {
    expectTrue(pageText(context).includes("This vault is encrypted."), "the state");
    expectTrue(buttonsNamed(context, "Encrypt this vault").length === 0, "nothing to encrypt");
    buttonsNamed(context, "Show the key")[0]?.click();
    await settle();
    const field = context.canvasElement.ownerDocument.querySelector<HTMLInputElement>(
      "#vault-encryption-key",
    );
    expectTrue(field?.value === KEY && field.readOnly, "the key, read only");
    expectTrue(pageText(context).includes("Keep it private"), "it says to keep it private");
    buttonsNamed(context, "Close").at(-1)?.click();
    await settle();
    // The dialog leaves over its exit motion, so the key goes with it a moment after the click.
    await waitUntil(
      () => !context.canvasElement.ownerDocument.documentElement.outerHTML.includes(KEY),
      "the key leaves the page with the dialog",
    );
  },
};

/**
 * A vault that syncs to a backend says what to do first, and has no button to press.
 */
export const SyncsFirst: Story<EncryptionArgs> = {
  name: "Encryption: a vault that syncs says to remove the backend first",
  args: { screen: "syncs" },
  play: (context) => {
    expectTrue(pageText(context).includes("syncs to a storage backend"), "the reason");
    expectTrue(buttonsNamed(context, "Encrypt this vault").length === 0, "no button");
    return Promise.resolve();
  },
};

/**
 * A key store that cannot keep the key refuses before anything changes, and says so.
 */
export const KeyStoreRefuses: Story<EncryptionArgs> = {
  name: "Encryption: a key store that cannot keep the key changes nothing",
  args: { screen: "keyStoreRefused" },
  play: async (context) => {
    buttonsNamed(context, "Encrypt this vault")[0]?.click();
    await settle();
    buttonsNamed(context, "Encrypt").at(-1)?.click();
    await settle();
    const page = pageText(context);
    expectTrue(page.includes("Nothing was changed"), "nothing changed");
    expectTrue(page.includes("Windows Credential Manager"), "and why");
    expectTrue(page.includes("This vault's files are plain on this disk."), "still plain");
  },
};

/**
 * The key dialog on its own, for the pixel baselines of both themes.
 */
export const KeyDialog: Story<EncryptionArgs> = {
  name: "Encryption: the key to copy",
  args: { screen: "key" },
  play: (context) => {
    expectTrue(pageText(context).includes("Key for My vault"), "the title");
    return Promise.resolve();
  },
};

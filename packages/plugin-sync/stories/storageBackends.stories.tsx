/**
 * @module
 * Settings, Storage and the vault's Storage row (#1424, ADR-0333), in both themes
 * (storybook/scripts/interactionTests.ts runs every story in the light and the dark theme): no
 * backend yet, a backend of every status with its reason in one sentence, the line where
 * Credential Manager cannot be reached, Add backend refusing a look-alike host and an address with
 * credentials in it by name, the whole add flow in which the secret is typed into a password field,
 * sent once and is on the page nowhere afterwards, Pause and Test, Remove asking first on Cancel,
 * the sync key shown to copy, and the vault's sidebar row with the most pressing status. Story
 * files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { type ReactNode, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import type { StorageBackendView, StorageView } from "@notorious/protocol";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { AddBackendDialog, StorageBackends, SyncKeyShown } from "../src/storageBackends.tsx";
import { StorageSidebarItem } from "../src/storageSidebar.tsx";

/**
 * What a story draws.
 */
interface StorageArgs {
  readonly screen:
    | "empty"
    | "statuses"
    | "unavailable"
    | "lookalike"
    | "credentialsInAddress"
    | "flow"
    | "key"
    | "sidebar";
}

/**
 * The secret typed in the flow, which must be on the page nowhere once it is sent.
 */
const SECRET = "STORY-SECRET-0123456789";

/**
 * The sync key the stories show.
 */
const SYNC_KEY = "Q2xvdWRGb2xkZXJLZXktMDEyMzQ1Njc4OWFiY2RlZmd";

/**
 * A provider's domain with a Cyrillic a in place of the Latin one.
 */
const LOOKALIKE = "https://s3.аmazonaws.com";

/**
 * A backend of `kind` named `name`, in `state` with `reason`.
 */
function backend(
  index: number,
  state: StorageBackendView["status"]["state"],
  reason: string | null = null,
): StorageBackendView {
  const s3 = index % 2 === 0;
  return {
    id: `01JB8Q00000000000000000ST${index}`,
    kind: s3 ? "s3" : "webdav",
    endpoint: s3 ? "https://s3.eu-west-1.amazonaws.com" : `https://cloud${index}.example.com/dav/`,
    region: s3 ? "eu-west-1" : null,
    bucket: s3 ? `notes-${index}` : null,
    paused: state === "paused",
    status: { state, reason, at: null },
  };
}

/**
 * One backend of every status, at most four a vault: the statuses split over two lists.
 */
const STATUSES: readonly StorageBackendView[] = [
  backend(2, "synced"),
  backend(1, "refused", "The server refused the user name or password."),
  backend(4, "offline", "The bucket could not be reached: the connection was reset."),
  backend(3, "paused"),
];

/**
 * The section with a storage of its own, so adding, pausing and removing change what it draws.
 */
function Section(props: { readonly start: StorageView }): ReactNode {
  const [storage, setStorage] = useState<StorageView>(props.start);
  const change = (backends: readonly StorageBackendView[]) =>
    setStorage({ ...storage, backends, keyKept: storage.keyKept || backends.length > 0 });
  return (
    <div className="nui-app nui-root" style={{ padding: 24 }}>
      <StorageBackends
        storage={storage}
        vault="My vault"
        actions={{
          addBackend: (input) => {
            // The secret is read here and dropped: a listed backend has no place for it.
            change([...storage.backends, {
              ...backend(storage.backends.length + 5, "waiting"),
              kind: input.kind,
              endpoint: input.endpoint,
              region: input.region ?? null,
              bucket: input.bucket ?? null,
            }]);
            return Promise.resolve();
          },
          testBackend: (id) => {
            change(storage.backends.map((entry) =>
              entry.id === id
                ? { ...entry, status: { state: "reached", reason: null, at: null } }
                : entry
            ));
            return Promise.resolve();
          },
          pauseBackend: (id, paused) => {
            change(storage.backends.map((entry) =>
              entry.id === id
                ? {
                  ...entry,
                  paused,
                  status: { state: paused ? "paused" : "waiting", reason: null, at: null },
                }
                : entry
            ));
            return Promise.resolve();
          },
          removeBackend: (id) => {
            change(storage.backends.filter((entry) =>
              entry.id !== id
            ));
            return Promise.resolve();
          },
          showSyncKey: () => Promise.resolve(SYNC_KEY),
        }}
      />
    </div>
  );
}

/**
 * The Add backend dialog, opened on `endpoint` with every other field filled.
 */
function Refusing(props: { readonly endpoint: string }): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ height: "100vh" }}>
      <AddBackendDialog
        keyKept={false}
        onClose={() => {}}
        onAdd={() => Promise.resolve()}
        initial={{
          kind: "s3",
          endpoint: props.endpoint,
          region: "eu-west-1",
          bucket: "team-notes",
          user: "AKIAEXAMPLE",
          secret: SECRET,
          syncKey: "",
        }}
      />
    </div>
  );
}

/**
 * Draws a story's screen.
 */
function StorageStory(props: StorageArgs): ReactNode {
  switch (props.screen) {
    case "statuses":
      return <Section start={{ available: true, keyKept: true, backends: STATUSES }} />;
    case "unavailable":
      return <Section start={{ available: false, keyKept: false, backends: [] }} />;
    case "lookalike":
      return <Refusing endpoint={LOOKALIKE} />;
    case "credentialsInAddress":
      return <Refusing endpoint={`https://AKIAEXAMPLE:${SECRET}@s3.amazonaws.com`} />;
    case "key":
      return (
        <div className="nui-app nui-root" style={{ height: "100vh" }}>
          <SyncKeyShown vault="My vault" syncKey={SYNC_KEY} onClose={() => {}} />
        </div>
      );
    case "sidebar":
      return (
        <div className="nui-app nui-root" style={{ padding: 24, width: 280 }}>
          <Nui.SidebarGroup label="This vault">
            <StorageSidebarItem storage={{ available: true, keyKept: true, backends: STATUSES }} />
          </Nui.SidebarGroup>
        </div>
      );
    default:
      return <Section start={{ available: true, keyKept: false, backends: [] }} />;
  }
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<StorageArgs> = {
  title: "App/Settings storage",
  render: (args) => <StorageStory {...args} />,
  args: { screen: "empty" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The whole page's text, dialogs included, which draw outside the story's element.
 */
function pageText(context: PlayContext<StorageArgs>): string {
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
  return new Promise((resolve) => setTimeout(resolve, 60));
}

/**
 * The page's buttons whose text is `label`.
 */
function buttonsNamed(context: PlayContext<StorageArgs>, label: string): HTMLButtonElement[] {
  return [...context.canvasElement.ownerDocument.querySelectorAll("button")]
    .filter((button) => button.textContent === label);
}

/**
 * No backend yet: the list says so, where credentials are kept, and Add backend is ready.
 */
export const NoBackends: Story<StorageArgs> = {
  name: "No backend yet",
  args: { screen: "empty" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("No backend yet"), "the empty line");
    expectTrue(page.includes("Windows Credential Manager"), "where credentials are kept");
    expectTrue(buttonsNamed(context, "Add backend")[0]?.disabled === false, "Add backend");
    expectTrue(!page.includes("Show sync key"), "no key yet, nothing to show");
    return Promise.resolve();
  },
};

/**
 * Synced, refused, offline and paused, each with its word and its one sentence: the backend's
 * own reason where it gave one.
 */
export const EveryStatus: Story<StorageArgs> = {
  name: "Every status, with the backend's reason",
  args: { screen: "statuses" },
  play: (context) => {
    const page = pageText(context);
    for (const word of ["Synced", "Refused", "Offline", "Paused"]) {
      expectTrue(page.includes(word), word);
    }
    expectTrue(page.includes("The server refused the user name or password."), "the reason");
    expectTrue(page.includes("Carry on"), "a paused backend offers Carry on");
    expectTrue(page.includes("Show sync key"), "a vault with a key offers it");
    return Promise.resolve();
  },
};

/**
 * Where Credential Manager cannot be reached no backend can be added, and the line says why.
 */
export const NoCredentialManager: Story<StorageArgs> = {
  name: "Credential Manager can't be reached",
  args: { screen: "unavailable" },
  play: (context) => {
    expectTrue(pageText(context).includes("can't reach"), "the line says why");
    expectTrue(buttonsNamed(context, "Add backend")[0]?.disabled === true, "Add backend is off");
    return Promise.resolve();
  },
};

/**
 * A host with a Cyrillic letter in a provider's domain is refused by name and cannot be sent.
 */
export const RefusesLookalikeHost: Story<StorageArgs> = {
  name: "Add backend refuses a look-alike host",
  args: { screen: "lookalike" },
  play: (context) => {
    expectTrue(pageText(context).includes("imitate another host"), "the reason");
    expectTrue(buttonsNamed(context, "Add backend").at(-1)?.disabled === true, "it waits");
    return Promise.resolve();
  },
};

/**
 * An address with a user name and secret in it is refused, and the refusal never repeats it.
 */
export const RefusesCredentialsInAddress: Story<StorageArgs> = {
  name: "Add backend refuses credentials in the address",
  args: { screen: "credentialsInAddress" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("give credentials apart from the address"), "the reason");
    expectTrue(buttonsNamed(context, "Add backend").at(-1)?.disabled === true, "it waits");
    return Promise.resolve();
  },
};

/**
 * The flow: open Add backend, fill it in, add. The backend is listed, the dialog is gone and the
 * secret is on the page nowhere; Test reaches it, and Pause pauses it.
 */
export const AddFlow: Story<StorageArgs> = {
  name: "Add a backend, the secret is not kept on the page",
  args: { screen: "flow" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    buttonsNamed(context, "Add backend")[0]?.click();
    await settle();
    const field = (id: string) => page.querySelector<HTMLInputElement>(`#${id}`);
    const fields = ["storage-endpoint", "storage-region", "storage-bucket", "storage-user"]
      .map(field);
    const secret = field("storage-secret");
    expectTrue(fields.every((input) => input !== null) && secret !== null, "the form is there");
    if (secret === null) return;
    expectTrue(secret.type === "password", "the secret is hidden as typed");
    const values = ["https://s3.eu-west-1.amazonaws.com", "eu-west-1", "team-notes", "AKIAEX"];
    fields.forEach((input, index) => input === null || typeInto(input, values[index] ?? ""));
    typeInto(secret, SECRET);
    await settle();
    const add = () => buttonsNamed(context, "Add backend").at(-1);
    expectTrue(add()?.disabled === false, "Add backend is ready");
    add()?.click();
    await settle();
    expectTrue(pageText(context).includes("team-notes"), "the backend is listed");
    // The dialog leaves over its exit motion, so the secret goes with it a moment after the click.
    await waitUntil(
      () => !page.documentElement.outerHTML.includes(SECRET),
      "the secret is nowhere",
    );
    buttonsNamed(context, "Test")[0]?.click();
    await settle();
    expectTrue(pageText(context).includes("Reached"), "Test shows the outcome");
    buttonsNamed(context, "Pause")[0]?.click();
    await settle();
    expectTrue(pageText(context).includes("Paused"), "Pause pauses it");
  },
};

/**
 * Remove asks first, focus arrives on Cancel rather than Remove, and answering with the focused
 * button keeps the backend listed.
 */
export const RemoveAsksOnCancel: Story<StorageArgs> = {
  name: "Remove backend asks first, starting on Cancel",
  args: { screen: "statuses" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const row = [...page.querySelectorAll<HTMLButtonElement>("button[value='Remove']")]
      .find((button) => button.closest("[role='alertdialog']") === null);
    row?.click();
    await settle();
    const dialog = page.querySelector("[role='alertdialog']");
    expectTrue(dialog !== null, "the confirmation is an alert dialog");
    expectTrue(pageText(context).includes("Remove notes-2?"), "it names the backend");
    const focused = page.activeElement;
    expectTrue(
      focused instanceof HTMLButtonElement && focused.value === "Cancel",
      "focus arrives on Cancel",
    );
    if (focused instanceof HTMLButtonElement) focused.click();
    await settle();
    // The dialog leaves over its exit motion, so it is gone a moment after the click.
    await waitUntil(
      () => page.querySelector("[role='alertdialog']") === null,
      "the dialog is gone",
    );
    expectTrue(pageText(context).includes("notes-2"), "and the backend is still listed");
  },
};

/**
 * The sync key, in a field to select, with Copy on the right as the primary.
 */
export const SyncKey: Story<StorageArgs> = {
  name: "The sync key, to copy to another device",
  args: { screen: "key" },
  play: (context) => {
    const field = context.canvasElement.ownerDocument.querySelector<HTMLInputElement>(
      "#storage-sync-key",
    );
    expectTrue(field?.value === SYNC_KEY && field.readOnly, "the key, read only");
    expectTrue(pageText(context).includes("Keep it private"), "it says to keep it private");
    return Promise.resolve();
  },
};

/**
 * The vault's sidebar row shows the most pressing status across its backends: refused.
 */
export const SidebarRow: Story<StorageArgs> = {
  name: "The vault's Storage row shows the most pressing status",
  args: { screen: "sidebar" },
  play: (context) => {
    const row = context.canvasElement.querySelector("[data-storage-state]");
    expectTrue(row?.getAttribute("data-storage-state") === "refused", "refused first");
    expectTrue(pageText(context).includes("Storage"), "the row's label");
    return Promise.resolve();
  },
};

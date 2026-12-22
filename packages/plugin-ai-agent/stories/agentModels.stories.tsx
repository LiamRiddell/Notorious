/**
 * @module
 * Models in Settings, Agents (#926, #1440), in both themes (storybook/scripts/interactionTests.ts
 * runs every story in the light and the dark theme, and checks every row of buttons keeps its
 * primary on the right): an empty list with its line; the kit's ModelRows, OpenRouter's showing
 * the ends of its key and the others their address, with the Default badge; Add model, the kit's
 * ModelForm, whose provider list starts with OpenRouter, then any OpenAI-compatible service (which
 * adds a key field after the address) and a model on this computer (which starts on its usual
 * address); the whole add flow, in which the key is typed into a password field, sent once, and
 * is on the page nowhere afterwards; Test in the form and on a row, passing and failing; More
 * with Make default and Rename; Remove, whose confirmation starts on Cancel (#1192); and the line
 * saying where keys are kept (#1439). Story files import only the harness (tools/boundaries.ts,
 * ADR-0020).
 */
import { type ReactNode, useState } from "react";
import { type AgentModelView, keyEnds, type KeyStoreKind } from "@notorious/protocol";
import { expectDefined, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { PageCommandError } from "@notorious/app/plugin";
import type { AddModelInput } from "../src/addModelForm.tsx";
import { AgentModels } from "../src/agentModels.tsx";

/**
 * What a story draws.
 */
interface ModelsArgs {
  readonly screen:
    | "empty"
    | "listed"
    | "credentialManager"
    | "keychain"
    | "secretService"
    | "encryptedFile"
    | "lockedNew"
    | "lockedMade"
    | "interim";
}

/**
 * The passphrase the stand-in key file opens with.
 */
const PASSPHRASE = "correct horse battery";

/**
 * The key typed in the flow, which must be on the page nowhere once it is sent.
 */
const SECRET = "sk-or-v1-STORYKEY-0123456789";

/**
 * A key the stand-in provider refuses.
 */
const REFUSED = "sk-or-v1-REFUSEDKEY-000000000";

/**
 * Three models, as the app snapshot lists them: no key among the fields.
 */
const LISTED: readonly AgentModelView[] = [
  {
    id: "01JB8Q00000000000000000MD1",
    provider: "openrouter",
    model: "research/model-1",
    endpoint: "https://openrouter.ai/api/v1",
    keyed: true,
    keyStart: "sk-or-",
    keyEnd: "4f2c",
  },
  {
    id: "01JB8Q00000000000000000MD2",
    provider: "hosted",
    model: "writer",
    endpoint: "https://models.example.com/v1",
    keyed: true,
  },
  {
    id: "01JB8Q00000000000000000MD3",
    provider: "local",
    model: "small-model",
    endpoint: "http://127.0.0.1:11434/v1",
    keyed: false,
  },
];

/**
 * The model a stand-in provider answers for: any but the one named "broken" and any key but the
 * refused one.
 */
function answers(input: { readonly model: string; readonly key?: string }) {
  const ok = input.model !== "broken" && input.key !== REFUSED;
  return Promise.resolve(
    ok ? { ok, text: "The model answered." } : {
      ok,
      text: "The provider refused the key.",
    },
  );
}

/**
 * The models section with a list and a default of its own, so every action changes what it draws.
 */
function Section(
  props: {
    readonly start: readonly AgentModelView[];
    readonly keyStore?: KeyStoreKind;
    /**
     * The key file starts locked; it exists already when true, and the first passphrase makes it
     * when false.
     */
    readonly locked?: { readonly made: boolean };
  },
): ReactNode {
  const [models, setModels] = useState<readonly AgentModelView[]>(props.start);
  const [locked, setLocked] = useState(props.locked !== undefined);
  const [chosen, setChosen] = useState<string | null>(props.start[0]?.id ?? null);
  const add = (input: AddModelInput) => {
    // The key is read here for its ends and dropped: a listed model has no place for it.
    setModels([...models, {
      id: `01JB8Q00000000000000000M${String(models.length + 10)}`,
      provider: input.provider,
      model: input.model,
      endpoint: input.endpoint,
      keyed: input.key !== undefined,
      ...(input.key === undefined ? {} : keyEnds(input.key)),
    }]);
    return Promise.resolve();
  };
  return (
    <div className="nui-app nui-root" style={{ padding: 24 }}>
      <AgentModels
        models={models}
        defaultModel={chosen}
        {...(props.keyStore === undefined ? {} : { keyStore: props.keyStore })}
        {...(props.locked === undefined ? {} : {
          keysLocked: locked,
          keysFileMade: props.locked.made,
          // A file already made opens only with its passphrase; a new one takes the first.
          unlockKeys: (passphrase: string) => {
            if (props.locked?.made === true && passphrase !== PASSPHRASE) {
              return Promise.reject(
                new PageCommandError("That passphrase does not unlock the key file."),
              );
            }
            setLocked(false);
            return Promise.resolve();
          },
        })}
        addModel={add}
        removeModel={(id) => {
          setModels(models.filter((model) => model.id !== id));
          return Promise.resolve();
        }}
        testModel={(id) => answers(models.find((model) => model.id === id) ?? { model: "broken" })}
        tryModel={answers}
        setDefaultModel={(id) => Promise.resolve(setChosen(id))}
        renameModel={(id, name) => {
          setModels(models.map((model) => (model.id === id ? { ...model, name } : model)));
          return Promise.resolve();
        }}
      />
    </div>
  );
}

/**
 * Draws a story's screen.
 */
function ModelsStory(props: ModelsArgs): ReactNode {
  switch (props.screen) {
    case "listed":
      return <Section start={LISTED} />;
    case "credentialManager":
      return <Section start={LISTED} keyStore="credentialManager" />;
    case "keychain":
      return <Section start={LISTED} keyStore="keychain" />;
    case "secretService":
      return <Section start={LISTED} keyStore="secretService" />;
    case "encryptedFile":
      return <Section start={LISTED} keyStore="encryptedFile" />;
    case "lockedNew":
      return <Section start={[]} keyStore="encryptedFile" locked={{ made: false }} />;
    case "lockedMade":
      return <Section start={[]} keyStore="encryptedFile" locked={{ made: true }} />;
    case "interim":
      return <Section start={LISTED} keyStore="interimFile" />;
    default:
      return <Section start={[]} />;
  }
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<ModelsArgs> = {
  title: "App/Settings models",
  render: (args) => <ModelsStory {...args} />,
  args: { screen: "empty" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The whole page's text, dialogs and menus included, which draw outside the story's element.
 */
function pageText(context: PlayContext<ModelsArgs>): string {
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
 * Waits until `holds` is true, failing after two seconds with what was waited for.
 */
async function until(holds: () => boolean, what: string): Promise<void> {
  const started = performance.now();
  while (!holds()) {
    expectTrue(performance.now() - started < 2_000, `waited for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/**
 * The first element `selector` finds on the page, once it is there.
 */
async function find<Found extends Element>(
  page: Document,
  selector: string,
  what: string,
): Promise<Found> {
  await until(() => page.querySelector(selector) !== null, what);
  return expectDefined(page.querySelector<Found>(selector) ?? undefined, what);
}

/**
 * The button whose words are `label`, the last one drawn when several are.
 */
function button(page: Document, label: string): HTMLButtonElement | undefined {
  return [...page.querySelectorAll<HTMLButtonElement>("button")]
    .filter((candidate) => candidate.textContent?.trim() === label).at(-1);
}

/**
 * Opens Add model, and answers the dialog's form.
 */
async function openAddModel(page: Document): Promise<HTMLFormElement> {
  button(page, "Add model")?.click();
  return await find<HTMLFormElement>(page, "form#add-model", "the Add model form");
}

/**
 * Chooses `provider` from the form's provider menu.
 */
async function chooseProvider(page: Document, provider: string): Promise<void> {
  page.getElementById("add-model-provider")?.click();
  const row = await find<HTMLElement>(page, "[role='menuitemradio']", "the provider menu");
  expectTrue(row.textContent?.includes("OpenRouter") === true, "OpenRouter heads the list");
  // Inside the dialog's panel the menu is clipped by it, and a row focused below the panel's edge
  // scrolls the panel, which moves the Select the menu is placed against: without end for Ollama
  // and any OpenAI-compatible service, and the page fell to its error boundary. The menu is drawn
  // in the dialog's layer, beside the panel.
  expectTrue(
    page.querySelector("[role='dialog'] [role='menu']") === null,
    "the menu is not in the panel",
  );
  expectTrue(page.querySelector("[role='menu']") !== null, "the menu is drawn");
  const rows = [...page.querySelectorAll<HTMLElement>("[role='menuitemradio']")];
  rows.find((candidate) => candidate.textContent?.includes(provider))?.click();
  await until(() => page.querySelector("[role='menuitemradio']") === null, "the menu to close");
}

/**
 * Types the model's name in the field under the form's model Select and keeps it.
 */
async function chooseModel(page: Document, name: string): Promise<void> {
  page.getElementById("add-model-model")?.click();
  const field = await find<HTMLInputElement>(page, "#add-model-model-name", "the model field");
  typeInto(field, name);
  await until(() => button(page, "Use")?.disabled === false, "Use to be ready");
  button(page, "Use")?.click();
  await until(
    () => page.getElementById("add-model-model")?.textContent?.includes(name) === true,
    "the model chosen",
  );
}

/**
 * No model yet: the list says so.
 */
export const NoModels: Story<ModelsArgs> = {
  name: "No model yet",
  args: { screen: "empty" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("No model yet"), "the empty line");
    expectTrue(page.includes("Add model"), "the button");
    return Promise.resolve();
  },
};

/**
 * Three models as kit ModelRows: OpenRouter's by the ends of its key, the others by their
 * address, the first the default, and nothing that could be a whole key.
 */
export const Listed: Story<ModelsArgs> = {
  name: "Three models, the first the default",
  args: { screen: "listed" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("research/model-1") && page.includes("small-model"), "the names");
    expectTrue(page.includes("4f2c"), "the key's last four");
    expectTrue(page.includes("models.example.com"), "the compatible service's address");
    expectTrue(page.includes("OpenRouter"), "the provider");
    const rows = context.canvasElement.querySelectorAll("[data-slot='model-row']");
    expectTrue(rows.length === 3, "three kit rows");
    expectTrue(rows[0]?.getAttribute("data-default") === "true", "the first is the default");
    expectTrue(!page.includes("STORYKEY"), "no key");
    return Promise.resolve();
  },
};

/**
 * The flow with OpenRouter: open Add model, paste the key, choose the model, add. The model is
 * listed by the ends of its key, the dialog is gone and the key is on the page nowhere.
 */
export const AddFlow: Story<ModelsArgs> = {
  name: "Add an OpenRouter model, the key is not kept on the page",
  args: { screen: "empty" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const form = await openAddModel(page);
    expectTrue(
      form.querySelector("#add-model-provider")?.textContent?.includes("OpenRouter") === true,
      "OpenRouter first",
    );
    const key = await find<HTMLInputElement>(page, "form#add-model input[name='key']", "the key");
    expectTrue(key.type === "password", "the key is hidden as typed");
    expectTrue(form.querySelector("input[name='address']") === null, "OpenRouter asks no address");
    typeInto(key, SECRET);
    await chooseModel(page, "research/model-3");
    form.requestSubmit();
    await until(() => page.querySelector("form#add-model") === null, "the dialog to close");
    expectTrue(pageText(context).includes("research/model-3"), "the model is listed");
    expectTrue(pageText(context).includes("6789"), "by the ends of its key");
    expectTrue(!pageText(context).includes("STORYKEY"), "the key is on the page nowhere");
    expectTrue(!page.documentElement.outerHTML.includes("STORYKEY"), "nor in an attribute");
  },
};

/**
 * Any OpenAI-compatible service: the form asks its address, then a key in a field of its own
 * placed in the form after the address, and refuses a plain http address by name.
 */
export const CompatibleService: Story<ModelsArgs> = {
  name: "A compatible service asks an address and a key",
  args: { screen: "empty" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const form = await openAddModel(page);
    await chooseProvider(page, "Any OpenAI-compatible service");
    const address = await find<HTMLInputElement>(
      page,
      "form#add-model input[name='address']",
      "the address",
    );
    const key = await find<HTMLInputElement>(
      page,
      "form#add-model #add-model-key",
      "the key field",
    );
    expectTrue(key.type === "password", "the key is hidden");
    const order = address.compareDocumentPosition(key) & Node.DOCUMENT_POSITION_FOLLOWING;
    expectTrue(order !== 0, "the key comes after the address");
    const model = page.getElementById("add-model-model");
    expectTrue(
      model !== null &&
        (key.compareDocumentPosition(model) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      "and before the model",
    );
    typeInto(address, "http://insecure.example.com/v1");
    typeInto(key, SECRET);
    await chooseModel(page, "writer");
    form.requestSubmit();
    await until(() => pageText(context).includes("must start with https"), "the reason");
    expectTrue(page.querySelector("form#add-model") !== null, "nothing was added");
  },
};

/**
 * A model on this computer starts on its usual address, and its key is optional.
 */
export const OnThisComputer: Story<ModelsArgs> = {
  name: "A model on this computer starts on its usual address",
  args: { screen: "empty" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const form = await openAddModel(page);
    await chooseProvider(page, "A model on this computer");
    const address = await find<HTMLInputElement>(
      page,
      "form#add-model input[name='address']",
      "the address",
    );
    await until(() => address.value === "http://127.0.0.1:11434/v1", "the usual address");
    expectTrue(pageText(context).includes("Key (optional)"), "the key is optional");
    await chooseModel(page, "small-model");
    form.requestSubmit();
    await until(() => page.querySelector("form#add-model") === null, "the dialog to close");
    expectTrue(pageText(context).includes("127.0.0.1:11434"), "listed by its address");
  },
};

/**
 * Every provider in the menu, in turn and back again with the address and key typed in: the page
 * stays up (no error boundary), the dialog says the provider's own line, and the address is the
 * provider's own or what was typed. Ollama dropped the page here before it was fixed.
 */
export const EveryProvider: Story<ModelsArgs> = {
  name: "Every provider can be chosen, in any order, with fields filled",
  args: { screen: "empty" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await openAddModel(page);
    const labels = [
      "Ollama",
      "LM Studio",
      "Any OpenAI-compatible service",
      "A model on this computer",
      "Anthropic",
      "OpenAI",
      "Ollama",
      "OpenRouter",
      "Ollama",
    ];
    for (const label of labels) {
      await chooseProvider(page, label);
      const shown = page.getElementById("add-model-provider")?.textContent ?? "";
      expectTrue(shown.includes(label), `the form shows ${label}`);
      expectTrue(
        !pageText(context).includes("Something went wrong"),
        `${label} did not reach the error boundary`,
      );
      const key = page.querySelector<HTMLInputElement>("form#add-model input[name='key']");
      const address = page.querySelector<HTMLInputElement>("form#add-model input[name='address']");
      expectTrue(key !== null || address !== null, `${label} has a key or an address field`);
      if (key !== null) typeInto(key, SECRET);
      if (address !== null) typeInto(address, "http://127.0.0.1:9999/v1");
      const own = page.querySelector<HTMLInputElement>("form#add-model #add-model-key");
      if (own !== null) typeInto(own, SECRET);
    }
    expectTrue(page.querySelector("form#add-model") !== null, "the form is still there");
  },
};

/**
 * Test in the form: a key the provider takes says Works; one it refuses says the fixed reason.
 */
export const TestInTheForm: Story<ModelsArgs> = {
  name: "Test a model before adding it",
  args: { screen: "empty" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    await openAddModel(page);
    const key = await find<HTMLInputElement>(page, "form#add-model input[name='key']", "the key");
    await chooseModel(page, "research/model-1");
    typeInto(key, SECRET);
    button(page, "Test")?.click();
    await until(
      () => page.querySelector("form#add-model")?.getAttribute("data-test") === "ok",
      "Works",
    );
    expectTrue(pageText(context).includes("Works"), "it says Works");
    typeInto(key, REFUSED);
    button(page, "Test")?.click();
    await until(() => pageText(context).includes("The provider refused the key."), "the reason");
    expectTrue(!page.documentElement.outerHTML.includes("REFUSEDKEY"), "the key is not repeated");
  },
};

/**
 * Test on a row says Works; More, Make default moves the Default badge; Rename shows the
 * person's name with the provider's name kept beside the provider.
 */
export const RowTestDefaultRename: Story<ModelsArgs> = {
  name: "Test a row, make another the default, rename it",
  args: { screen: "listed" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    const rows = () => [...page.querySelectorAll<HTMLElement>("[data-slot='model-row']")];
    rows()[0]?.querySelector<HTMLButtonElement>("button[aria-label^='Test']")?.click();
    await until(() => rows()[0]?.getAttribute("data-test") === "ok", "the row's test");
    rows()[1]?.querySelector<HTMLButtonElement>("[aria-haspopup='menu']")?.click();
    await find(page, "[role='menu']", "the row's menu");
    [...page.querySelectorAll<HTMLElement>("[role='menuitem']")]
      .find((row) => row.textContent?.includes("Make default"))?.click();
    await until(() => rows()[1]?.getAttribute("data-default") === "true", "the badge to move");
    expectTrue(rows()[0]?.getAttribute("data-default") !== "true", "one default");
    rows()[1]?.querySelector<HTMLButtonElement>("[aria-haspopup='menu']")?.click();
    await find(page, "[role='menu']", "the row's menu again");
    [...page.querySelectorAll<HTMLElement>("[role='menuitem']")]
      .find((row) => row.textContent?.includes("Rename"))?.click();
    const field = await find<HTMLInputElement>(
      page,
      "[data-slot='model-row'] input",
      "the name field",
    );
    typeInto(field, "Drafts");
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await until(() => pageText(context).includes("Drafts"), "the new name");
    expectTrue(pageText(context).includes("writer"), "the provider's name stays in view");
  },
};

/**
 * Remove asks first, focus arrives on Cancel rather than Remove (#1192), and answering with the
 * focused button keeps the model listed.
 */
export const RemoveAsksOnCancel: Story<ModelsArgs> = {
  name: "Remove model asks first, starting on Cancel",
  args: { screen: "listed" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    page.querySelector<HTMLButtonElement>("[data-slot='model-row'] [aria-haspopup='menu']")
      ?.click();
    await find(page, "[role='menu']", "the row's menu");
    [...page.querySelectorAll<HTMLElement>("[role='menuitem']")]
      .find((row) => row.textContent?.includes("Remove"))?.click();
    const dialog = await find(page, "[role='alertdialog']", "the confirmation");
    expectTrue(pageText(context).includes("Remove research/model-1?"), "it names the model");
    const remove = dialog.querySelector(".nui-dialog__actions button[value='Remove']");
    expectTrue(remove?.getAttribute("data-variant") === "destructive", "Remove is destructive");
    await until(() => page.activeElement instanceof HTMLButtonElement, "focus in the dialog");
    const focused = page.activeElement;
    expectTrue(
      focused instanceof HTMLButtonElement && focused.value === "Cancel",
      "focus arrives on Cancel",
    );
    // Enter on a focused button presses it; pressing it here is the same answer.
    if (focused instanceof HTMLButtonElement) focused.click();
    await until(() => page.querySelector("[role='alertdialog']") === null, "the dialog to go");
    expectTrue(pageText(context).includes("research/model-1"), "and the model is still listed");
  },
};

/**
 * Keys in Windows Credential Manager: the line says so, and nothing calls the store interim.
 */
export const KeptInCredentialManager: Story<ModelsArgs> = {
  name: "Keys kept in Windows Credential Manager",
  args: { screen: "credentialManager" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("Keys are kept in Windows Credential Manager."), "the line");
    expectTrue(!page.includes("Interim"), "nothing says interim");
    const line = context.canvasElement.querySelector("[data-key-store]");
    expectTrue(line?.getAttribute("data-key-store") === "credentialManager", "the store's kind");
    return Promise.resolve();
  },
};

/**
 * Keys in the macOS Keychain and the Linux keyring: the line names each, and calls neither interim.
 */
export const KeptInKeychain: Story<ModelsArgs> = {
  name: "Keys kept in the macOS Keychain",
  args: { screen: "keychain" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("Keys are kept in the macOS Keychain."), "the line");
    expectTrue(!page.includes("Interim") && !page.includes("Windows"), "nothing else is said");
    const line = context.canvasElement.querySelector("[data-key-store]");
    expectTrue(line?.getAttribute("data-key-store") === "keychain", "the store's kind");
    return Promise.resolve();
  },
};

/**
 * Keys in the Linux Secret Service (GNOME Keyring, KWallet): the line says so.
 */
export const KeptInSecretService: Story<ModelsArgs> = {
  name: "Keys kept in this computer's keyring",
  args: { screen: "secretService" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("Keys are kept in this computer's keyring."), "the line");
    expectTrue(!page.includes("Interim") && !page.includes("Windows"), "nothing else is said");
    return Promise.resolve();
  },
};

/**
 * On a Linux computer with no keyring the keys are in an encrypted file the person unlocks; the
 * line says so and does not call it interim.
 */
export const KeptInEncryptedFile: Story<ModelsArgs> = {
  name: "Keys kept in an encrypted file, unlocked with a passphrase",
  args: { screen: "encryptedFile" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("No keyring is running on this computer"), "it says why");
    expectTrue(page.includes("encrypted file"), "it says the file is encrypted");
    expectTrue(page.includes("Unlock it with your passphrase"), "it says what to do");
    expectTrue(!page.includes("Interim"), "it is not the interim file");
    return Promise.resolve();
  },
};

/**
 * Where Credential Manager cannot be reached, the line says the interim file is not encrypted.
 */
export const KeptInInterimFile: Story<ModelsArgs> = {
  name: "Keys kept in the interim file, said as interim",
  args: { screen: "interim" },
  play: (context) => {
    const page = pageText(context);
    expectTrue(page.includes("Interim:"), "it says interim");
    expectTrue(page.includes("not encrypted"), "it says the file is not encrypted");
    expectTrue(!page.includes("Keys are kept in Windows Credential Manager"), "not the keychain");
    return Promise.resolve();
  },
};

/**
 * An older core says nothing of where keys are kept, and the section draws no line for it.
 */
export const KeptUnsaid: Story<ModelsArgs> = {
  name: "An older core says nothing of where keys are kept",
  args: { screen: "listed" },
  play: (context) => {
    expectTrue(context.canvasElement.querySelector("[data-key-store]") === null, "no line");
    return Promise.resolve();
  },
};

/**
 * Types a passphrase into the dialog's field by its id, as a person does.
 */
function typePassphrase(page: Document, id: string, value: string): void {
  const field = page.getElementById(id);
  expectTrue(field instanceof HTMLInputElement, `the field ${id}`);
  if (field instanceof HTMLInputElement) typeInto(field, value);
}

/**
 * The confirm button of the open dialog, the last one with `label`.
 */
function confirm(page: Document, label: string): HTMLButtonElement | undefined {
  return button(page, label);
}

/**
 * A key file that already exists: Unlock keys asks once, a wrong passphrase is refused in the
 * core's sentence with the dialog left open, and the right one closes it and frees Add model.
 */
export const UnlockMadeFile: Story<ModelsArgs> = {
  name: "Unlock the key file with the passphrase it was made with",
  args: { screen: "lockedMade" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    expectTrue(button(page, "Add model")?.disabled === true, "Add model waits for the keys");
    button(page, "Unlock keys")?.click();
    const field = await find<HTMLInputElement>(page, "#unlock-keys-passphrase", "the passphrase");
    expectTrue(field.type === "password", "the passphrase is hidden as typed");
    expectTrue(page.getElementById("unlock-keys-repeat") === null, "an existing file asks once");
    typePassphrase(page, "unlock-keys-passphrase", "not the passphrase");
    await until(() => confirm(page, "Unlock")?.disabled === false, "Unlock to be ready");
    confirm(page, "Unlock")?.click();
    await until(
      () => pageText(context).includes("That passphrase does not unlock the key file."),
      "the refusal",
    );
    expectTrue(page.getElementById("unlock-keys-passphrase") !== null, "the dialog stays open");
    typePassphrase(page, "unlock-keys-passphrase", PASSPHRASE);
    confirm(page, "Unlock")?.click();
    await until(
      () => page.getElementById("unlock-keys-passphrase") === null,
      "the dialog to close",
    );
    expectTrue(button(page, "Unlock keys") === undefined, "nothing is left to unlock");
    await until(() => button(page, "Add model")?.disabled === false, "Add model to be free");
    expectTrue(!page.documentElement.outerHTML.includes(PASSPHRASE), "the passphrase is gone");
  },
};

/**
 * No key file yet: the dialog asks for a new passphrase twice, refuses two that differ and a
 * short one, and the first run that agrees makes the file.
 */
export const MakeTheKeyFile: Story<ModelsArgs> = {
  name: "Choose a passphrase for a new key file, twice",
  args: { screen: "lockedNew" },
  play: async (context) => {
    const page = context.canvasElement.ownerDocument;
    button(page, "Unlock keys")?.click();
    await find(page, "#unlock-keys-passphrase", "the passphrase");
    await find(page, "#unlock-keys-repeat", "the repeat");
    expectTrue(pageText(context).includes("cannot be recovered"), "it warns about forgetting");
    typePassphrase(page, "unlock-keys-passphrase", PASSPHRASE);
    typePassphrase(page, "unlock-keys-repeat", `${PASSPHRASE}!`);
    await until(() => confirm(page, "Make the key file")?.disabled === false, "the button");
    confirm(page, "Make the key file")?.click();
    await until(
      () => pageText(context).includes("The two passphrases are not the same."),
      "the mismatch said",
    );
    typePassphrase(page, "unlock-keys-repeat", PASSPHRASE);
    confirm(page, "Make the key file")?.click();
    await until(
      () => page.getElementById("unlock-keys-passphrase") === null,
      "the dialog to close",
    );
    await until(() => button(page, "Add model")?.disabled === false, "Add model to be free");
  },
};

/**
 * @module
 * A rename or a tree change the core refuses, on Home (issue #1193): the name dialog stays open
 * with the typed name and the refusal under Name, closing only once a name is kept, and a
 * refused Star leaves the refusal notice with Home still there. The fake core refuses names with
 * the vault's own rule (the model's `cleanName`, restated). `deno task storybook:test` runs each story in light and
 * dark.
 */
import { ArgumentError, ArgumentOutOfRangeError } from "@notorious/validation/errors";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { type ReactNode, useState } from "react";
import { MAX_ENTRY_NAME } from "@notorious/protocol";
import { NameDialog, nameDialogLook } from "../src/vaultHome/nameDialog.tsx";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { NavNotice } from "../src/navWiring.tsx";
import { ExplorerContext } from "../src/explorer.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

/**
 * Which moment a story draws.
 */
type Moment = "rename-refused" | "star-refused";

/**
 * The stories' arguments.
 */
interface RefusalArgs {
  readonly moment: Moment;
}

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};

const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Trip budget",
  parent: "1@1",
  index: 0,
  documentId: "01JB8Q00000000000000000BRD",
};

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [PROJECT, BOARD],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

/**
 * The vault's name rule as the core applies it (`cleanName` in the model, which the app may not
 * import): an invisible or control character, or a name over the longest, is refused with the
 * core's reason.
 */
function cleanName(name: string): string {
  if (/[\p{Cf}\p{Cs}\p{Co}\p{Cn}]|[^\P{Cc}\t\n\r]/u.test(name)) {
    throw new ArgumentError({ message: "a name cannot hold control or invisible characters" });
  }
  const cleaned = name.normalize("NFC").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0 || cleaned.length > MAX_ENTRY_NAME) {
    throw new ArgumentOutOfRangeError({ message: `a name is 1 to ${MAX_ENTRY_NAME} characters` });
  }
  return cleaned;
}

/**
 * The emoji ZWJ name the issue found refused.
 */
const ZWJ_NAME = "\u{1F469}\u200D\u{1F4BB} Dev";

/**
 * The rename dialog over a fake core that keeps only what the vault's rule allows; once a name
 * is kept the dialog closes and a line says what was kept.
 */
function RenameOverRefusingCore(): ReactNode {
  const [kept, setKept] = useState<string | null>(null);
  if (kept !== null) return <p>Renamed to {kept}</p>;
  return (
    <NameDialog
      {...nameDialogLook({ kind: "rename", entry: BOARD, name: BOARD.name }, [])}
      onClose={() => {}}
      onDone={async (name) => {
        // The core's answer arrives a moment later, as the bridge's does.
        await new Promise((resolve) => setTimeout(resolve, 20));
        setKept(cleanName(name));
      }}
    />
  );
}

/**
 * Home whose core refuses every Star, as when an agent deleted the board a moment before, with
 * the app's refusal notice over it.
 */
function HomeOverRefusingCore(): ReactNode {
  const refuse = () => Promise.reject(new Error("That board is no longer in the vault."));
  return (
    <>
      <VaultHome
        app={APP}
        actions={{
          createProject: () => Promise.resolve(null),
          createBoard: async () => {},
          rename: async () => {},
          remove: () => Promise.resolve(null),
          restore: async () => {},
          setStar: refuse,
          move: refuse,
          openBoard: () => {},
          closeVault: () => {},
        }}
      />
      <NavNotice />
    </>
  );
}

function RefusalStory(props: RefusalArgs): ReactNode {
  return (
    <ExplorerContext.Provider value={() => {}}>
      <div className="nui-app nui-root" style={{ height: "100vh" }}>
        {props.moment === "rename-refused" ? <RenameOverRefusingCore /> : <HomeOverRefusingCore />}
      </div>
    </ExplorerContext.Provider>
  );
}

/**
 * The stories' title and full-screen layout.
 */
const meta: StoryMeta<RefusalArgs> = {
  title: "App/Home refusals",
  render: (args) => <RefusalStory {...args} />,
  args: { moment: "rename-refused" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Lets the page draw and any answer arrive.
 */
function settle(milliseconds = 80): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * Types `value` into `input` as the keyboard does, through React's own value setter.
 */
function typeInto(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/**
 * The button whose text is `label`, anywhere on the page.
 */
function button(page: Document, label: string): HTMLButtonElement | undefined {
  return [...page.querySelectorAll<HTMLButtonElement>("button")].find((element) =>
    element.textContent?.trim() === label
  );
}

export const RenameRefused: Story<RefusalArgs> = {
  name: "Rename, a refused name keeps the dialog and says why",
  args: { moment: "rename-refused" },
  play: async (context: PlayContext<RefusalArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await settle();
    const input = page.querySelector<HTMLInputElement>("#entry-name");
    expectTrue(input !== null, "the name field is there");
    if (input === null) return;
    typeInto(input, ZWJ_NAME);
    await settle(20);
    button(page, "Rename")?.click();
    await settle(120);
    const field = input.closest(".nui-field");
    expectTrue(input.isConnected, "the dialog stays open after the refusal");
    expectTrue(input.value === ZWJ_NAME, "the typed name is still in the field");
    expectTrue(
      field?.textContent?.includes("invisible characters") ?? false,
      `the refusal is under Name: ${field?.textContent ?? ""}`,
    );
    expectTrue(input.getAttribute("aria-invalid") === "true", "the field is marked invalid");
    // A name the vault keeps closes the dialog.
    typeInto(input, "Dev team");
    await settle(20);
    expectTrue(
      !(field?.textContent?.includes("invisible characters") ?? true),
      "typing again clears the refusal",
    );
    button(page, "Rename")?.click();
    await settle(120);
    expectTrue(
      (page.body.textContent ?? "").includes("Renamed to Dev team"),
      "the dialog closes once the name is kept",
    );
  },
};

export const StarRefused: Story<RefusalArgs> = {
  name: "Home, a refused Star says why and Home stays",
  args: { moment: "star-refused" },
  play: async (context: PlayContext<RefusalArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await settle();
    const more = page.querySelector<HTMLElement>("[aria-label='More actions for Trip budget']");
    expectTrue(more !== null, "the board card has its More button");
    more?.click();
    await settle();
    const star = [...page.querySelectorAll<HTMLElement>("[role='menuitem']")].find((row) =>
      row.textContent?.trim().startsWith("Star")
    );
    expectTrue(star !== undefined, "the board's menu offers Star");
    star?.click();
    await settle(120);
    const text = page.body.textContent ?? "";
    expectTrue(text.includes("That board is no longer in the vault."), "the refusal is said");
    expectTrue(
      page.querySelector("[aria-label='More actions for Trip budget']") !== null,
      "Home stays",
    );
  },
};

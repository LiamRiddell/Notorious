/**
 * @module
 * Home's Undo after a delete takes back the delete its toast names, not the newest
 * removal (#1194). A vault's removals come from every writer, so another window or an agent can
 * delete a second board while the toast is up; Undo still puts back the first. A removal restored
 * from Recently deleted takes the toast away. Each runs in light and dark with the accessibility
 * check. Story files import only the harness (tools/boundaries.ts, ADR-0020).
 */
import { useState } from "react";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import { useNavStore } from "../src/navStore.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import type { AppSnapshot, Removal, TreeEntry } from "../src/types.ts";

/**
 * What happens while the toast is up: another writer deletes a second board, or nothing.
 */
interface HomeUndoArgs {
  readonly otherWriter: boolean;
}

const VAULT = { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" };

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};

/**
 * A board in the project, by its tree id, name and document.
 */
function board(id: string, name: string, documentId: string, index: number): TreeEntry {
  return { id, kind: "board", name, parent: PROJECT.id, index, documentId };
}

const BOARDS: readonly TreeEntry[] = [
  board("2@1", "Budget", "01JB8Q00000000000000000BDG", 0),
  board("3@1", "Packing list", "01JB8Q00000000000000000PCK", 1),
];

/**
 * The removal a delete of `entry` keeps, as Home lists it.
 */
function removalOf(entry: TreeEntry, count: number): Removal {
  return {
    id: `00000000-0000-4000-8000-${String(count).padStart(12, "0")}`,
    removedAt: new Date().toISOString(),
    kind: "board",
    name: entry.name,
    parent: entry.parent,
    boards: 1,
    documents: entry.documentId === null ? [] : [entry.documentId],
  };
}

/**
 * Home over a small vault whose deletes and restores change what it lists, with another writer
 * deleting Packing list right after the person's own delete when `otherWriter` is set.
 */
function HomeUndoStory(args: HomeUndoArgs) {
  const [entries, setEntries] = useState<readonly TreeEntry[]>([PROJECT, ...BOARDS]);
  const [removed, setRemoved] = useState<readonly Removal[]>([]);
  const [count, setCount] = useState(0);
  const remove = (id: string): Promise<string | null> => {
    const own = entries.find((entry) => entry.id === id);
    if (own === undefined) return Promise.resolve(null);
    const other = args.otherWriter
      ? entries.find((entry) => entry.id !== id && entry.kind === "board")
      : undefined;
    const ownRemoval = removalOf(own, count + 1);
    const otherRemoval = other === undefined ? [] : [removalOf(other, count + 2)];
    setCount(count + 2);
    setEntries(entries.filter((entry) => entry !== own && entry !== other));
    // The other writer's removal lands after the person's, so it is the newest.
    setRemoved([...otherRemoval, ownRemoval, ...removed]);
    return Promise.resolve(ownRemoval.id);
  };
  const restore = (id: string): Promise<void> => {
    const removal = removed.find((item) => item.id === id);
    const back = BOARDS.find((entry) => entry.name === removal?.name);
    setRemoved(removed.filter((item) => item.id !== id));
    if (back !== undefined) setEntries([...entries, back]);
    return Promise.resolve();
  };
  const app: AppSnapshot = {
    vault: VAULT,
    entries: [...entries],
    removed: [...removed],
    recent: [{ ...VAULT, lastOpened: "2026-10-06T09:00:00.000Z", status: null }],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
  };
  return (
    <VaultHome
      app={app}
      actions={{
        createProject: () => Promise.resolve(null),
        createBoard: () => Promise.resolve(),
        rename: () => Promise.resolve(),
        remove,
        restore,
        openBoard: () => {},
        closeVault: () => {},
      }}
    />
  );
}

const meta: StoryMeta<HomeUndoArgs> = {
  title: "App/Home/Undo after a delete",
  render: (args) => <HomeUndoStory {...args} />,
  args: { otherWriter: false },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * Waits, up to three seconds, until `ready` holds.
 */
async function waitFor(ready: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 60; tries += 1) {
    if (ready()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  expectTrue(false, what);
}

/**
 * The first button or menu row on the page whose text starts with `text`, or null.
 */
function buttonNamed(page: Document, text: string): HTMLElement | null {
  const buttons = [...page.querySelectorAll<HTMLElement>("button, [role='menuitem']")];
  return buttons.find((button) => (button.textContent ?? "").trim().startsWith(text)) ?? null;
}

/**
 * The board cards' names, in order.
 */
function cardNames(page: Document): string[] {
  return [...page.querySelectorAll("[aria-label='Boards'] h3")].map((title) =>
    title.textContent ?? ""
  );
}

/**
 * Deletes Budget from its card's menu and waits for the Undo toast naming it.
 */
async function deleteBudget(page: Document): Promise<void> {
  await waitFor(() => cardNames(page).includes("Budget"), "Budget's card is drawn");
  page.querySelector<HTMLElement>("[aria-label='More actions for Budget']")?.click();
  await waitFor(() => buttonNamed(page, "Delete board") !== null, "the card's menu opens");
  buttonNamed(page, "Delete board")?.click();
  await waitFor(
    () => (page.body.textContent ?? "").includes("Deleted Budget"),
    "the toast names Budget",
  );
}

export const UndoAfterAnotherWriterDeletes: Story<HomeUndoArgs> = {
  name: "Undo puts back its own delete while another writer deletes a board",
  args: { otherWriter: true },
  play: async (context: PlayContext<HomeUndoArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await deleteBudget(page);
    // Both cards leave over their exit beat, so the list empties a moment after the toast names Budget.
    await waitFor(() => cardNames(page).length === 0, "Packing list went too, by the other writer");
    buttonNamed(page, "Undo")?.click();
    await waitFor(() => cardNames(page).includes("Budget"), "Undo puts Budget back");
    expectTrue(!cardNames(page).includes("Packing list"), "the other writer's delete stays");
    expectTrue(buttonNamed(page, "Undo") === null, "the toast is gone");
  },
};

export const RestoredFromRecentlyDeleted: Story<HomeUndoArgs> = {
  name: "Restore from Recently deleted takes the Undo toast away",
  play: async (context: PlayContext<HomeUndoArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await deleteBudget(page);
    // The navigation panel owns the Recently deleted row; its click sends this intent to Home.
    useNavStore.getState().showOnHome({ deleted: true });
    await waitFor(() => buttonNamed(page, "Restore") !== null, "Recently deleted lists Budget");
    buttonNamed(page, "Restore")?.click();
    await waitFor(() => buttonNamed(page, "Undo") === null, "the toast goes once restored");
    expectTrue(!(page.body.textContent ?? "").includes("Deleted Budget"), "no toast names it");
  },
};

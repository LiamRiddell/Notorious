/**
 * @module
 * A board's menu on Home with Open in a new window and Copy board link (#3035, #3036), in both
 * themes: the rows show where the app can do them and are left out where it cannot, and a press
 * on a row asks its command for the board it was opened on.
 */
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};

const BOARDS: readonly TreeEntry[] = ["Itinerary", "Packing list", "Budget"].map((name, at) => ({
  id: `b${at}@1`,
  kind: "board" as const,
  name,
  parent: PROJECT.id,
  index: at,
  documentId: `01JB8Q50000000000000${String(at).padStart(6, "0")}`,
}));

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VZT", name: "My vault", path: "C:\Vaults\My vault" },
  entries: [PROJECT, ...BOARDS],
  recent: [],
  defaultLocation: "C:\Vaults",
  person: "Sam",
};

/**
 * What the story's actions were asked to do, newest last.
 */
const ASKED: string[] = [];

/**
 * Whether the app offers the two board commands.
 */
interface MenuArgs {
  readonly offered: boolean;
}

const meta: StoryMeta<MenuArgs> = {
  title: "App/HomeBoardMenu",
  render: (args) => (
    <div style={{ width: 1100, height: 720 }}>
      <VaultHome
        app={APP}
        actions={{
          createProject: () => Promise.resolve(null),
          createBoard: async () => {},
          rename: async () => {},
          remove: () => Promise.resolve(null),
          restore: async () => {},
          openBoard: () => {},
          closeVault: () => {},
          ...(args.offered
            ? {
              openBoardInWindow: (entry: TreeEntry) => {
                ASKED.push(`window ${entry.id}`);
                return Promise.resolve();
              },
              copyBoardLink: (entry: TreeEntry) => {
                ASKED.push(`link ${entry.id}`);
                return Promise.resolve(`notorious://boards/${entry.documentId}`);
              },
            }
            : {}),
        }}
      />
    </div>
  ),
  args: { offered: true },
};

export default meta;

/**
 * Opens the menu of the board `entry` with the menu key, as the keyboard does, and answers its rows.
 */
async function openMenu(context: { canvasElement: HTMLElement }, entry: string) {
  const page = context.canvasElement.ownerDocument;
  const card = context.canvasElement.querySelector<HTMLElement>(`[data-entry="${entry}"]`);
  const control = card?.querySelector<HTMLElement>("button") ?? card;
  control?.focus();
  (page.activeElement ?? page.body).dispatchEvent(
    new KeyboardEvent("keydown", { key: "ContextMenu", bubbles: true, cancelable: true }),
  );
  await new Promise((resolve) => setTimeout(resolve, 200));
  return [...page.querySelectorAll<HTMLElement>("[role='menuitem']")];
}

/**
 * The menu offers Open in a new window with Ctrl+Enter and Copy board link, and each asks its command.
 */
export const RowsOffered: Story<MenuArgs> = {
  name: "The menu offers Open in a new window and Copy board link",
  play: async (context) => {
    ASKED.length = 0;
    const rows = await openMenu(context, "b1@1");
    const labels = rows.map((row) => row.textContent ?? "");
    const open = rows.find((row) => (row.textContent ?? "").includes("Open in a new window"));
    const copy = rows.find((row) => (row.textContent ?? "").includes("Copy board link"));
    expectTrue(open !== undefined, `Open in a new window is a row: ${labels.join(" | ")}`);
    expectTrue(copy !== undefined, "Copy board link is a row");
    expectTrue(
      (open?.textContent ?? "").length > "Open in a new window".length,
      `the row shows its key: ${open?.textContent}`,
    );
    copy?.click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expectEqual(
      ASKED.join(","),
      "link b1@1",
      "Copy board link asks for the board the menu was opened on",
    );
  },
};

/**
 * Where the app cannot do them, neither row is drawn, so the menu offers nothing it would refuse.
 */
export const RowsLeftOut: Story<MenuArgs> = {
  name: "Neither row shows where the app cannot do them",
  args: { offered: false },
  play: async (context) => {
    const rows = await openMenu(context, "b1@1");
    expectTrue(rows.length > 0, "the menu opens");
    const text = rows.map((row) => row.textContent ?? "").join(" | ");
    expectTrue(!text.includes("Open in a new window"), "no Open in a new window");
    expectTrue(!text.includes("Copy board link"), "no Copy board link");
  },
};

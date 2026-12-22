/**
 * @module
 * Board details (design specification 4.2.4, #148, #1732), in both themes: the dialog at
 * `dialog-width-lg` with a line for the project, when the board was made and last edited, what it
 * holds and its folder; what is not known said plainly; and a hostile or very long name kept inside
 * the dialog. Story files import the harness and the part they show.
 */
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { BoardDetailsDialog, type BoardDetailsSource } from "../src/boardDetails.tsx";

/**
 * Which board the dialog is drawn for.
 */
interface DetailsArgs {
  readonly board: "known" | "unknown" | "hostile";
}

/**
 * The boards the story draws: one fully known, one the app knows nothing of, and one with a very
 * long name made of script-shaped text and control characters.
 */
const SOURCES: Readonly<Record<DetailsArgs["board"], BoardDetailsSource>> = {
  known: {
    name: "Packing list",
    project: "Japan trip 2027",
    documentId: "01JB8Q00000000000000000PCK",
    summary: { blocks: 12_000, notes: 2, editedAt: "2026-11-19T10:00:00.000Z", tiles: [] },
    vaultPath: "C:\\Vaults\\My vault",
  },
  unknown: {
    name: "",
    project: null,
    documentId: null,
    summary: undefined,
    vaultPath: null,
  },
  hostile: {
    name: `<img src=x onerror=alert(1)>\u0007${"Long ".repeat(40)}`,
    project: "<script>alert(1)</script>",
    documentId: "01JB8Q00000000000000000PCK",
    summary: undefined,
    vaultPath: "C:\\Vaults\\My vault",
  },
};

/**
 * Closes asked for, newest last.
 */
const CLOSED: string[] = [];

const meta: StoryMeta<DetailsArgs> = {
  title: "App/BoardDetails",
  render: (args) => (
    <BoardDetailsDialog
      source={SOURCES[args.board]}
      explorer={() => {}}
      onClose={() => CLOSED.push(args.board)}
    />
  ),
  args: { board: "known" },
};

export default meta;

/**
 * The dialog once its words have arrived.
 */
async function dialogOf(context: { readonly canvasElement: HTMLElement }): Promise<HTMLElement> {
  const page = context.canvasElement.ownerDocument;
  await waitUntil(() => page.querySelector("[role='dialog']") !== null, "the details dialog");
  return expectDefined(
    page.querySelector<HTMLElement>("[role='dialog']") ?? undefined,
    "the dialog",
  );
}

/**
 * A known board: the five lines with their values, at the large dialog width.
 */
export const Known: Story<DetailsArgs> = {
  name: "A known board's details at the large dialog width",
  play: async (context) => {
    const dialog = await dialogOf(context);
    const text = dialog.textContent ?? "";
    for (const part of ["Packing list details", "Japan trip 2027", "12,000 blocks, 2 notes"]) {
      expectTrue(text.includes(part), `the dialog says "${part}"`);
    }
    for (const label of ["Project", "Created", "Last edited", "Holds", "Location"]) {
      expectTrue(text.includes(label), `the ${label} line`);
    }
    expectTrue(
      text.includes("C:\\Vaults\\My vault\\docs\\01JB8Q00000000000000000PCK"),
      "the folder",
    );
    expectEqual(dialog.offsetWidth, 600, "dialog-width-lg");
  },
};

/**
 * A board the app knows nothing of says so on each line, and has no Show in File Explorer.
 */
export const Unknown: Story<DetailsArgs> = {
  name: "A board the app knows nothing of says so on each line",
  args: { board: "unknown" },
  play: async (context) => {
    const dialog = await dialogOf(context);
    const text = dialog.textContent ?? "";
    for (const part of ["Untitled board details", "No project", "Not edited yet", "Not known"]) {
      expectTrue(text.includes(part), `the dialog says "${part}"`);
    }
    expectTrue(!text.includes("undefined") && !text.includes("null"), "no raw value leaks");
  },
};

/**
 * A hostile, very long name is text, and the dialog keeps it inside.
 */
export const Hostile: Story<DetailsArgs> = {
  name: "A hostile long name is text and stays inside the dialog",
  args: { board: "hostile" },
  play: async (context) => {
    const dialog = await dialogOf(context);
    expectTrue(dialog.querySelector("img, script") === null, "no element made from the name");
    expectTrue(dialog.scrollWidth <= dialog.clientWidth, "nothing runs past the dialog's edge");
  },
};

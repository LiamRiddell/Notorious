/**
 * @module
 * Home with a thousand boards (#2826), in both themes: only the cards in view and a few rows round
 * them are drawn, however far Home is scrolled, and a resize that changes the columns keeps the
 * view (`homeWindowPlays.ts`). The thousand boards are in one project.
 */
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import {
  endThenHomeInTheList,
  homeIsNotStolen,
} from "../../../storybook/harness/homeListKeysPlays.ts";
import {
  resizeAndScrollKeepTheView,
  thousandBoardsDrawABoundedNumber,
} from "../../../storybook/harness/homeWindowPlays.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  index: 0,
  documentId: null,
};

/**
 * The thousand boards of the project, numbered so their names sort and read in order.
 */
const BOARDS: readonly TreeEntry[] = Array.from({ length: 1_000 }, (_value, at) => ({
  id: `b${at}@1`,
  kind: "board" as const,
  name: `Board ${String(at).padStart(4, "0")}`,
  parent: PROJECT.id,
  index: at,
  documentId: `01JB8Q40000000000000${String(at).padStart(6, "0")}`,
}));

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VZT", name: "My vault", path: "C:\Vaults\My vault" },
  entries: [PROJECT, ...BOARDS],
  recent: [],
  defaultLocation: "C:\Vaults",
  person: "Sam",
};

const meta: StoryMeta<Record<string, never>> = {
  title: "App/HomeBoards, 1,000",
  render: () => (
    <div data-home-frame="" style={{ width: "min(100%, 1100px)", height: 720 }}>
      <style>
        {"[data-home-frame] .nui-workspace, [data-home-frame] .nui-page { height: 100%; }"}
      </style>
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
          homeChoice: (_command, input) =>
            Promise.resolve({
              view: input["view"] === "list" ? "list" : "grid",
              sort: "name",
              starredOnly: false,
            }),
        }}
      />
    </div>
  ),
  args: {},
};

export default meta;

/**
 * A bounded number of cards at the top, the middle and the end, the last board reached by scrolling.
 */
export const Bounded: Story<Record<string, never>> = {
  name: "A thousand boards draw a bounded number of cards",
  play: (context) => thousandBoardsDrawABoundedNumber(context.canvasElement),
};

/**
 * The grid made narrower and wider while scrolled: bounded, each card once.
 */
export const Resized: Story<Record<string, never>> = {
  name: "A resize and a scroll keep the view",
  play: (context) => resizeAndScrollKeepTheView(context.canvasElement),
};

/**
 * In the list, End takes the keyboard to the last of the thousand rows and Home brings it back to
 * the first (#3668).
 */
export const ListEndThenHome: Story<Record<string, never>> = {
  name: "In the list, Home returns the keyboard to the first row after End",
  play: (context) => endThenHomeInTheList(context.canvasElement, "b0@1", "b999@1"),
};

/**
 * Home with a modifier, with Shift or in a field is not the list's.
 */
export const ListHomeIsNotStolen: Story<Record<string, never>> = {
  name: "In the list, Home in a field or with a modifier moves nothing",
  play: (context) => homeIsNotStolen(context.canvasElement, "b0@1"),
};

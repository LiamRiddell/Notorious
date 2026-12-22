/**
 * @module
 * Home with a thousand boards and a hundred of them starred (#3068), in both themes: Starred only
 * turned on and off with the frames timed (`homeFilterPlays.ts`, read by `deno task
 * storybook:home-starred`).
 */
import { useRef } from "react";
import type { HomeChosen } from "@notorious/protocol";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { starredOnlyHoldsFrames } from "../../../storybook/harness/homeFilterPlays.ts";
import { scrollHoldsFrames } from "../../../storybook/harness/homeScrollPlays.ts";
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
 * The thousand boards of the project; every tenth is starred.
 */
const BOARDS: readonly TreeEntry[] = Array.from({ length: 1_000 }, (_value, at) => ({
  id: `b${at}@1`,
  kind: "board" as const,
  name: `Board ${String(at).padStart(4, "0")}`,
  parent: PROJECT.id,
  index: at,
  documentId: `01JB8Q40000000000000${String(at).padStart(6, "0")}`,
  ...(at % 10 === 0 ? { starred: true } : {}),
}));

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VZT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [PROJECT, ...BOARDS],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

/**
 * Home keeping its own choice, as the core does, so the toggle changes what is shown.
 */
function Home() {
  const chosen = useRef<HomeChosen>({ view: "grid", sort: "name", starredOnly: false });
  return (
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
          homeChoice: (_command, input) => {
            const view = input["view"] === "list" ? "list" : "grid";
            const starredOnly = input["starredOnly"] === true;
            chosen.current = { view, sort: "name", starredOnly };
            return Promise.resolve(chosen.current);
          },
        }}
      />
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "App/HomeBoards, Starred only at 1,000",
  render: () => <Home />,
  args: {},
};

export default meta;

/**
 * Starred only turned on and off, the frames timed.
 */
export const Toggled: Story<Record<string, never>> = {
  name: "Starred only held steady at a thousand boards",
  // The play waits out the full window after its last press, so the glide is probably done, but how far it got
  // still depends on how fast the machine draws.
  tags: ["unsteady-picture"],
  play: (context) => starredOnlyHoldsFrames(context.canvasElement),
};

/**
 * The grid scrolled from the top to the end and back, the frames timed.
 */
export const GridScrolled: Story<Record<string, never>> = {
  name: "Scrolling the grid held steady at a thousand boards",
  tags: ["unsteady-picture"],
  play: (context) => scrollHoldsFrames(context.canvasElement, "grid"),
};

/**
 * The list scrolled from the top to the end and back, the frames timed.
 */
export const ListScrolled: Story<Record<string, never>> = {
  name: "Scrolling the list held steady at a thousand boards",
  tags: ["unsteady-picture"],
  play: (context) => scrollHoldsFrames(context.canvasElement, "list"),
};

import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { boardCardLook } from "../src/vaultHome/homeHelpers.ts";
import { VaultHome } from "../src/vaultHome/vaultHome.tsx";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const TILES = [
  { x: 0, y: 0, w: 60, h: 40, tone: "blue" as const },
  { x: 65, y: 10, w: 30, h: 30, tone: "amber" as const },
];

Deno.test("cards: a board's own blocks show as tiles once it has been opened here", () => {
  const look = boardCardLook({ blocks: 2, notes: 0, editedAt: null, tiles: TILES });
  assertEquals(look.preview, "tiles");
  assertEquals(look.blocks, TILES);
  assert(look.blocks !== TILES, "the kit is given its own copy");
});

Deno.test("cards: an empty board shows the empty canvas, and one never opened the notes picture", () => {
  assertEquals(boardCardLook({ blocks: 0, notes: 0, editedAt: null, tiles: [] }).preview, "empty");
  assertEquals(boardCardLook(undefined).preview, "notes");
  assertEquals(boardCardLook({ blocks: 3, notes: 1, editedAt: null }).preview, "notes");
});

const PROJECT: TreeEntry = {
  id: "1@1",
  kind: "project",
  name: "Japan trip 2027",
  parent: null,
  documentId: null,
  index: 0,
};
/**
 * The board's document id, which its summary and the working list are keyed by.
 */
const BOARD_ID = "01JB8Q00000000000000000BRD";

const BOARD: TreeEntry = {
  id: "2@1",
  kind: "board",
  name: "Trip budget",
  parent: "1@1",
  documentId: BOARD_ID,
  index: 0,
};

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [PROJECT, BOARD],
  recent: [],
  defaultLocation: "C:\\Users\\Sam\\Documents\\Notorious",
  person: "Sam",
  summaries: {
    [BOARD_ID]: { blocks: 2, notes: 0, editedAt: null, tiles: TILES },
  },
};

const ACTIONS = {
  createProject: () => Promise.resolve(null),
  trySample: () => Promise.resolve(null),
  createBoard: () => Promise.resolve(),
  rename: () => Promise.resolve(),
  remove: () => Promise.resolve(null),
  restore: () => Promise.resolve(),
  openBoard: () => {},
  closeVault: () => {},
};

Deno.test("cards: every card in the grid has its meta line, an unread board's too (#1190)", () => {
  const unread: TreeEntry = { ...BOARD, id: "3@1", name: "Packing list", documentId: "PCK" };
  const empty: TreeEntry = { ...BOARD, id: "4@1", name: "Old sketches", documentId: "OLD" };
  const html = renderToStaticMarkup(
    <VaultHome
      app={{
        ...APP,
        entries: [PROJECT, BOARD, unread, empty],
        summaries: { ...APP.summaries, OLD: { blocks: 0, notes: 0, editedAt: null } },
      }}
      actions={ACTIONS}
    />,
  );
  assertEquals(html.split("nui-board-card__meta").length - 1, 3, "a line on each card");
  assertStringIncludes(html, "2 blocks");
  assertStringIncludes(html, "Not opened here yet");
  assertStringIncludes(html, "Empty");
  // The grid sizes its columns by its own width (measured, `homeWindow.tsx`), so a starred card
  // keeps room for its name, and draws only the rows in view (#2826).
  assertStringIncludes(html, 'data-virtual-rows="home-boards"');
  assert(!html.includes("min-[1152px]:grid-cols-4"), "no longer four columns by the window");
});

Deno.test("cards: a hostile summary map still gives every card a line, never a crash", () => {
  const html = renderToStaticMarkup(
    <VaultHome
      app={{ ...APP, summaries: JSON.parse('{"__proto__": {"blocks": 0}}') }}
      actions={ACTIONS}
    />,
  );
  assertStringIncludes(html, "Not opened here yet");
});

Deno.test("cards: a board an agent is changing says so, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <VaultHome app={{ ...APP, working: [BOARD_ID] }} actions={ACTIONS} />
      </div>,
    );
    assertStringIncludes(html, "An agent is working on this board");
  }
  const quiet = renderToStaticMarkup(<VaultHome app={APP} actions={ACTIONS} />);
  assert(!quiet.includes("is working on this board"));
});

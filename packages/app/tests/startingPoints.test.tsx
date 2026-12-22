import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { ownField } from "@notorious/validation";
import { STARTING_POINTS, startingCalls, startingPoint } from "../src/startingPoints.ts";
import {
  ENTRY_MENU_WIDTH,
  STARTING_MENU_WIDTH,
  startingMenu,
  VaultHome,
} from "../src/vaultHome/vaultHome.tsx";
import { renamedTo } from "../src/boardIsland.tsx";
import { useAppStore } from "../src/store/appStore.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

/**
 * Ids in the form the board takes: a letter and twelve letters and digits.
 */
function counter(prefix: string): () => string {
  let next = 0;
  return () => `${prefix}${String(next++).padStart(12, "0")}`;
}

Deno.test("starting points: the five the spec names, in order, Blank first and empty", () => {
  assertEquals(STARTING_POINTS.map((point) => point.id), [
    "blank",
    "budget",
    "plan",
    "mind-map",
    "brainstorm",
  ]);
  assertEquals(startingCalls(startingPoint("blank"), counter("b"), counter("c")), []);
  assertEquals(startingPoint("blank").boardName, "Untitled board");
});

Deno.test("starting points: every block is a board.block.add, every connector joins two added blocks", () => {
  for (const point of STARTING_POINTS) {
    const calls = startingCalls(point, counter("b"), counter("c"));
    const added = calls.filter((call) => call.command === "board.block.add");
    const links = calls.filter((call) => call.command === "board.connector.add");
    assertEquals(added.length, point.blocks.length, point.id);
    assertEquals(links.length, point.links?.length ?? 0, point.id);
    assertEquals(added.length + links.length, calls.length, `${point.id}: nothing else`);
    const ids = new Set(added.map((call) => ownField(call.input["block"], "id")));
    assert(![...ids].includes(undefined), `${point.id}: every block has an id`);
    for (const link of links) {
      assert(ids.has(link.input["from"]), `${point.id}: a connector from a block`);
      assert(ids.has(link.input["to"]), `${point.id}: a connector to a block`);
      const id = link.input["id"];
      assert(typeof id === "string" && id.startsWith("c"), `${point.id}: a connector id`);
    }
    // Blocks come before the connectors that join them.
    const firstLink = calls.findIndex((call) => call.command === "board.connector.add");
    assert(
      firstLink === -1 || calls.slice(firstLink).every((c) => c.command !== "board.block.add"),
    );
  }
});

Deno.test("starting points: the Mind map is a marked root pill and four shapes on elbowed lines (#1902)", () => {
  const calls = startingCalls(startingPoint("mind-map"), counter("b"), counter("c"));
  const blocks = calls.filter((call) => call.command === "board.block.add")
    .map((call) => call.input["block"]);
  assertEquals(blocks.map((block) => ownField(block, "kind")), Array(5).fill("shape"));
  const rootStyle = ownField(blocks[0], "style");
  assertEquals([ownField(rootStyle, "mapRoot"), ownField(rootStyle, "mapLayout")], [
    true,
    "two_sided",
  ]);
  assert(
    blocks.slice(1).every((block) => ownField(ownField(block, "style"), "mapRoot") === undefined),
  );
  // Two branches on each side, each joined from the root's side into its facing side.
  const lines = calls.filter((call) => call.command === "board.connector.add")
    .map((call) => {
      const input = call.input;
      return `${input["fromAnchor"]} ${input["toAnchor"]} ${ownField(input["style"], "shape")}`;
    });
  assertEquals(lines, [
    "left right elbowed",
    "right left elbowed",
    "left right elbowed",
    "right left elbowed",
  ]);
});

Deno.test("startingPoint: an unknown or hostile id falls back to Blank", () => {
  for (const id of ["", "Budget", "__proto__", "constructor", "mind map", "x".repeat(10_000)]) {
    assertEquals(startingPoint(id).id, "blank", id.slice(0, 20));
  }
});

Deno.test("startingMenu: each starting point with its icon, tone and line, and its pick", () => {
  const picked: string[] = [];
  const entries = startingMenu((point) => picked.push(point));
  assertEquals(entries.map((entry) => entry.label), STARTING_POINTS.map((point) => point.label));
  assertEquals(entries[1]?.tone, "green");
  assertEquals(entries[0]?.tone, undefined, "Blank has no tone");
  assertEquals(entries[3]?.description, "A central idea ready for branches");
  entries[4]?.run?.();
  assertEquals(picked, ["brainstorm"]);
  assertEquals(STARTING_MENU_WIDTH, 320);
});

Deno.test("an empty project shows the starting points as cards, in both themes", () => {
  const project: TreeEntry = {
    id: "1@1",
    kind: "project",
    name: "Garden",
    parent: null,
    index: 0,
    documentId: null,
  };
  const app: AppSnapshot = {
    vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
    entries: [project],
    recent: [],
    defaultLocation: "C:\\Vaults",
    person: "Sam",
  };
  const actions = {
    createProject: () => Promise.resolve(null),
    createBoard: async () => {},
    rename: async () => {},
    remove: () => Promise.resolve(null),
    restore: async () => {},
    openBoard: () => {},
    closeVault: () => {},
  };
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <VaultHome app={app} actions={actions} />
      </div>,
    );
    assertStringIncludes(html, "Or start from");
    assertStringIncludes(html, 'aria-label="Starting points"');
    for (const point of STARTING_POINTS) assertStringIncludes(html, point.label);
  }
});

Deno.test("renamedTo: the switcher's committed name, trimmed, or empty for anything odd", () => {
  assertEquals(renamedTo({ title: "  Kitchen budget " }), "Kitchen budget");
  assertEquals(renamedTo({ title: 7 }), "");
  assertEquals(renamedTo(null), "");
  assertEquals(renamedTo("Kitchen"), "");
  assertEquals(renamedTo(Object.create({ title: "inherited" })), "", "own property only");
  assertEquals(renamedTo(Object.assign(() => {}, { title: "on a function" })), "");
  assertEquals(renamedTo({ title: "\t\n" }), "");
});

Deno.test("renamedTo: hostile: odd details and inherited names give no name and change nothing", async () => {
  await expectPrototypeUntouched(() => {
    for (const value of VALUE_EDGES) assertEquals(renamedTo(value), "");
    for (const value of VALUE_EDGES) {
      // Only text is a name; the corpus's one string is read as itself.
      assertEquals(renamedTo({ title: value }), typeof value === "string" ? value.trim() : "");
    }
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(renamedTo(JSON.parse(`{"${word}": {"title": "x"}}`)), "", word);
      assertEquals(renamedTo({ title: word }), word.trim(), word);
    }
  });
});

Deno.test("store: a board opened just made starts its rename; Home never does", () => {
  const board: TreeEntry = {
    id: "2@1",
    kind: "board",
    name: "Budget",
    parent: null,
    index: 0,
    documentId: "01JB8Q00000000000000000BRD",
  };
  const { openBoard, setRenaming } = useAppStore.getState();
  openBoard(board, true);
  assertEquals(useAppStore.getState().renaming, true);
  setRenaming(false);
  assertEquals(useAppStore.getState().renaming, false);
  openBoard(board);
  assertEquals(useAppStore.getState().renaming, false, "opening an existing board does not rename");
  openBoard(null, true);
  assertEquals(useAppStore.getState().renaming, false, "Home has nothing to rename");
});

Deno.test("a board's menu on Home is wider than the kit's menu, so Open in a new window is not cut", () => {
  // At the kit's 280 the label ended "Open in a new wi..." beside Ctrl + Enter.
  assert(ENTRY_MENU_WIDTH > 280);
});

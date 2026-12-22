import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { ownField } from "@notorious/validation";
import {
  MAX_PROJECT_NAME,
  NameDialog,
  nameDialogLook,
  nameTaken,
} from "../src/vaultHome/nameDialog.tsx";
import { pageHeader, VaultHome } from "../src/vaultHome/vaultHome.tsx";
import { sampleBoards, sampleCalls, sampleProjectName } from "../src/sampleProject.ts";
import type { AppSnapshot, TreeEntry } from "../src/types.ts";

const project = (id: string, name: string): TreeEntry => ({
  id,
  kind: "project",
  name,
  parent: null,
  index: 0,
  documentId: null,
});

const APP: AppSnapshot = {
  vault: { id: "01JB8Q00000000000000000VLT", name: "My vault", path: "C:\\Vaults\\My vault" },
  entries: [],
  recent: [],
  defaultLocation: "C:\\Vaults",
  person: "Sam",
};

const ACTIONS = {
  createProject: () => Promise.resolve(null),
  trySample: () => Promise.resolve(null),
  createBoard: async () => {},
  rename: async () => {},
  remove: () => Promise.resolve(null),
  restore: async () => {},
  openBoard: () => {},
  closeVault: () => {},
};

Deno.test("home: a new vault offers New project and the sample project, in both themes", () => {
  for (const theme of ["light", "dark"]) {
    const html = renderToStaticMarkup(
      <div data-theme={theme}>
        <VaultHome app={APP} actions={ACTIONS} />
      </div>,
    );
    assertStringIncludes(html, "Start your first project");
    assertStringIncludes(html, "New project");
    assertStringIncludes(html, "Try the sample project");
  }
  const { trySample: _trySample, ...withoutSample } = ACTIONS;
  const plain = renderToStaticMarkup(<VaultHome app={APP} actions={withoutSample} />);
  assert(!plain.includes("Try the sample project"), "no sample offered where it cannot be made");
});

Deno.test("home: a project with no boards says so, with New board as its one action", () => {
  const html = renderToStaticMarkup(
    <VaultHome
      app={{ ...APP, entries: [project("1@1", "Kitchen renovation")] }}
      actions={ACTIONS}
    />,
  );
  assertStringIncludes(html, "Kitchen renovation");
  assertStringIncludes(html, "No boards yet");
  assertStringIncludes(
    html,
    "A board is an infinite canvas for notes, stickies, shapes, images and links.",
  );
  assertEquals(html.split(">New board<").length - 1, 1, "New board once, under the empty state");
});

Deno.test("pageHeader: Recently deleted, nothing for an empty vault, or the project", () => {
  const base = {
    deletedShown: false,
    empty: false,
    current: project("1@1", "Japan"),
    boards: 3,
    renaming: false,
    newBoard: () => {},
  };
  assertEquals(pageHeader({ ...base, deletedShown: true }).title, "Recently deleted");
  assertEquals(pageHeader({ ...base, empty: true }), {});
  const shown = pageHeader(base);
  assertEquals([shown.title, shown.meta, shown.titleEditing], ["Japan", "3 boards", false]);
  assert(shown.actions !== undefined);
  const none = pageHeader({ ...base, boards: 0 });
  assertEquals([none.meta, none.actions], [undefined, undefined]);
  assertEquals(pageHeader({ ...base, current: undefined }).title, "Boards in no project");
  assertEquals(pageHeader({ ...base, current: undefined, renaming: true }).titleEditing, false);
});

Deno.test("nameTaken: trimmed and ignoring case; blank is never taken", () => {
  const taken = ["Japan trip 2027", " Kitchen "];
  assert(nameTaken("japan TRIP 2027", taken));
  assert(nameTaken("  Kitchen", taken));
  assert(!nameTaken("Japan trip", taken));
  assert(!nameTaken("   ", [" ", ""]));
  assert(!nameTaken("__proto__", []));
  assert(nameTaken("__proto__", ["__proto__"]));
});

Deno.test("nameDialogLook: a new project gets the placeholder, the limit and the other names", () => {
  const japan = project("1@1", "Japan");
  const projects = [japan, project("2@1", "Tax")];
  const fresh = nameDialogLook({ kind: "project", name: "" }, projects);
  assertEquals(fresh.placeholder, "Japan trip 2027");
  assertEquals(fresh.maxLength, MAX_PROJECT_NAME);
  assertEquals(fresh.taken, ["Japan", "Tax"]);
  const renaming = nameDialogLook({ kind: "rename", entry: japan, name: "Japan" }, projects);
  assertEquals(renaming.taken, ["Tax"], "a project's own name is not a clash");
  const board: TreeEntry = { ...project("3@1", "Budget"), kind: "board", documentId: "x" };
  assertEquals(
    nameDialogLook({ kind: "rename", entry: board, name: "Budget" }, projects).taken,
    undefined,
  );
});

Deno.test("NameDialog: a name in use shows the quiet hint and Create stays enabled", () => {
  const html = renderToStaticMarkup(
    <NameDialog
      {...nameDialogLook({ kind: "project", name: "japan" }, [project("1@1", "Japan")])}
      onClose={() => {}}
      onDone={async () => {}}
    />,
  );
  assertStringIncludes(html, "Another project is called this");
  assertStringIncludes(html, 'maxLength="120"');
});

Deno.test("sample project: four boards whose notes calculate, every block a board.block.add", () => {
  assertEquals(sampleProjectName(), "Japan trip 2027");
  assertEquals(sampleBoards().length, 4);
  let next = 0;
  const newId = () => `b${String(next++).padStart(12, "0")}`;
  for (const board of sampleBoards()) {
    const calls = sampleCalls(board, newId);
    assertEquals(calls.length, board.blocks.length);
    assert(calls.every((call) => call.command === "board.block.add"));
    assert(board.blocks.some((block) => block.kind === "note" && block.text?.includes("=")));
    // A block in a frame names a frame added before it on the same board.
    const ids = calls.map((call) => ownField(call.input["block"], "id"));
    calls.forEach((call, index) => {
      const parent = ownField(call.input["block"], "parent");
      if (parent === undefined) return;
      const at = ids.indexOf(parent);
      assert(at >= 0 && at < index, `${board.name}: a frame comes before what it holds`);
      assertEquals(board.blocks[at]?.kind, "frame");
    });
  }
});

import { NO_STYLE } from "@notorious/model/blocks";
import { assert, assertEquals } from "@std/assert";
import type { SceneBlock, SceneConnector } from "@notorious/canvas";
import { NEW_BLOCK } from "@notorious/commands";
import { read } from "@notorious/validation";
import { CALLS_PER_RUN, copyCalls, copyName, inRuns, parentsFirst } from "../src/duplicateBoard.ts";
import { entryMenu } from "../src/vaultHome/homeEntryMenu.tsx";
import { exportCall, starredFirst } from "../src/vaultHome/homeHelpers.ts";
import { moveEntries } from "../src/homeBoardMenu.ts";
import { exportSummary } from "../src/exportDialog.tsx";
import { vaultMenuEntries } from "../src/navigationVaultMenu.ts";
import type { TreeEntry } from "../src/types.ts";

const block = (id: string, parent: string | null = null, kind: SceneBlock["kind"] = "note") => ({
  id,
  kind,
  x: 0,
  y: 0,
  w: 100,
  h: 100,
  title: "",
  text: "",
  parent,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: NO_STYLE,
});

const entry = (kind: "project" | "board", name: string): TreeEntry => ({
  id: "1@1",
  kind,
  name,
  parent: null,
  index: 0,
  documentId: kind === "board" ? "01JB8Q00000000000000000BRD" : null,
});

Deno.test("copyName: Name (copy), then numbered when taken", () => {
  assertEquals(copyName("Planning", []), "Planning (copy)");
  assertEquals(copyName("Planning", ["Planning (copy)"]), "Planning (copy 2)");
  assertEquals(
    copyName("Planning", ["Planning (copy)", "Planning (copy 2)"]),
    "Planning (copy 3)",
  );
  assertEquals(copyName("__proto__", []), "__proto__ (copy)");
});

Deno.test("parentsFirst: every frame comes before what sits in it", () => {
  const blocks = [block("b3", "b2"), block("b2", "b1", "frame"), block("b1", null, "frame")];
  assertEquals(parentsFirst(blocks).map((item) => item.id), ["b1", "b2", "b3"]);
});

Deno.test("parentsFirst: a missing parent or a loop of parents puts the block at the top", () => {
  const orphan = parentsFirst([block("b1", "gone")]);
  assertEquals(orphan[0]?.parent, null);
  const looped = parentsFirst([block("b1", "b2", "frame"), block("b2", "b1", "frame")]);
  assertEquals(looped.length, 2, "every block is copied once");
  assert(looped.some((item) => item.parent === null), "the loop is broken");
  assertEquals(new Set(looped.map((item) => item.id)).size, 2);
});

Deno.test("copyCalls: blocks keep their ids, text and frames; connectors join copied blocks only", () => {
  const blocks = [
    { ...block("b1", null, "frame"), title: "Week one" },
    { ...block("b2", "b1"), text: "Flights: $450", collapsed: true },
  ];
  const connectors: SceneConnector[] = [
    { id: "c1", from: "b1", to: "b2", label: "" },
    { id: "c2", from: "b2", to: "gone", label: "x" },
  ];
  const calls = copyCalls(blocks, connectors);
  assertEquals(calls.map((call) => call.command), [
    "board.block.add",
    "board.block.add",
    "board.connector.add",
  ]);
  const second = read(NEW_BLOCK, calls[1]?.input["block"]);
  assertEquals([second.parent, second.text, second.collapsed], [
    "b1",
    "Flights: $450",
    true,
  ]);
  assert(!("label" in (calls[2]?.input ?? {})), "an empty label is left out");
});

Deno.test("inRuns: a large board is copied in runs that each fit one board.run", () => {
  const calls = Array.from({ length: CALLS_PER_RUN * 2 + 1 }, (_, index) => ({
    command: "board.block.add",
    input: { index },
  }));
  const runs = inRuns(calls);
  assertEquals(runs.map((run) => run.length), [CALLS_PER_RUN, CALLS_PER_RUN, 1]);
  assertEquals(runs.flat(), calls, "nothing lost or reordered");
  assertEquals(inRuns([]), []);
});

Deno.test("entryMenu: a board offers Open, Rename board, Duplicate and Delete board", () => {
  const done: string[] = [];
  const handlers = {
    open: () => done.push("open"),
    rename: () => done.push("rename"),
    duplicate: () => done.push("duplicate"),
    remove: () => done.push("remove"),
  };
  const menu = entryMenu(entry("board", "Planning"), handlers);
  assertEquals(menu.map((item) => item.label), [
    "Open",
    "Rename board",
    "Duplicate",
    "",
    "Delete board",
  ]);
  for (const item of menu) item.run?.();
  assertEquals(done, ["open", "rename", "duplicate", "remove"]);
  assert(menu.at(-1)?.danger, "Delete is drawn as destructive");
});

Deno.test("entryMenu: a project offers Open, Rename and Delete project, never Duplicate", () => {
  const menu = entryMenu(entry("project", "Japan"), {
    open: () => {},
    rename: () => {},
    duplicate: () => {},
    remove: () => {},
  });
  assertEquals(menu.map((item) => item.label), ["Open", "Rename", "", "Delete project"]);
  const { duplicate: _duplicate, ...withoutCopy } = {
    open: () => {},
    rename: () => {},
    duplicate: () => {},
    remove: () => {},
  };
  assertEquals(
    entryMenu(entry("board", "Planning"), withoutCopy).some((item) => item.label === "Duplicate"),
    false,
  );
});

Deno.test("export from Home: a project's menu and the navigation panel's vault menu offer it where it can run", () => {
  // A project offers Export project and a board does not; the switcher offers Export vault
  // only when the app can run it.
  const exported: string[] = [];
  const menu = entryMenu(entry("project", "Japan"), {
    open: () => {},
    rename: () => {},
    exportProject: (picked) => exported.push(picked.name),
    remove: () => {},
  });
  menu.find((item) => item.label === "Export project")?.run?.();
  assertEquals(exported, ["Japan"]);
  const board = entryMenu(entry("board", "Planning"), {
    open: () => {},
    rename: () => {},
    exportProject: () => {},
    remove: () => {},
  });
  assert(!board.some((item) => item.label === "Export project"));
  const handlers = {
    show: () => {},
    openVault: () => {},
    openInWindow: () => {},
    settings: () => {},
    exportVault: () => exported.push("vault"),
  };
  const rows = vaultMenuEntries([], false, true, handlers);
  rows.find((item) => item.label === "Export vault")?.run?.();
  assertEquals(exported, ["Japan", "vault"]);
});

Deno.test("exportSummary: a project or vault names its folder; a board its file", () => {
  assertEquals(
    exportSummary("Japan", { folder: "C:\\Exports", written: ["Japan/Planning.canvas"] }),
    "Exported Japan to C:\\Exports\\Japan",
  );
  assertEquals(
    exportSummary("Japan", {
      folder: "/home/x",
      written: ["Japan (2)/a.canvas", "Japan (2)/b.canvas"],
    }),
    "Exported Japan to /home/x/Japan (2)",
  );
  assertEquals(
    exportSummary("Planning", { folder: "C:\\Exports", written: ["Planning.canvas"] }),
    "Exported Planning.canvas to C:\\Exports",
  );
  assertEquals(
    exportSummary("Japan", { folder: "C:\\", written: [] }),
    "Japan had nothing to export",
  );
});

const project = (id: string, name: string): TreeEntry => ({
  id,
  kind: "project",
  name,
  parent: null,
  index: 0,
  documentId: null,
});

Deno.test("entryMenu: a board offers Move to project, Star and Export board in the plan's order", () => {
  const done: string[] = [];
  const menu = entryMenu(entry("board", "Planning"), {
    open: () => {},
    rename: () => {},
    duplicate: () => {},
    move: (picked, parent) => done.push(`move ${picked.name} ${parent}`),
    projects: [project("2@1", "Japan"), project("3@1", "Work")],
    star: (picked) => done.push(`star ${picked.name}`),
    exportBoard: (picked) => done.push(`export ${picked.name}`),
    remove: () => {},
  });
  assertEquals(menu.map((item) => item.label), [
    "Open",
    "Rename board",
    "Duplicate",
    "Move to project",
    "Star",
    "Export board",
    "",
    "Delete board",
  ]);
  // A board outside every project can go into either project, and nowhere else.
  const move = menu.find((item) => item.label === "Move to project");
  assertEquals(move?.items?.map((item) => item.label), ["Japan", "Work"]);
  move?.items?.[1]?.run?.();
  menu.find((item) => item.label === "Star")?.run?.();
  menu.find((item) => item.label === "Export board")?.run?.();
  assertEquals(done, ["move Planning 3@1", "star Planning", "export Planning"]);
});

Deno.test("entryMenu: a starred board offers Unstar; a project never offers Star or Move", () => {
  const handlers = {
    open: () => {},
    rename: () => {},
    move: () => {},
    projects: [project("2@1", "Japan")],
    star: () => {},
    exportBoard: () => {},
    remove: () => {},
  };
  const starred = entryMenu({ ...entry("board", "Planning"), starred: true }, handlers);
  assert(starred.some((item) => item.label === "Unstar"));
  assert(!starred.some((item) => item.label === "Star"));
  const labels = entryMenu(project("2@1", "Japan"), handlers).map((item) => item.label);
  for (const label of ["Star", "Unstar", "Move to project", "Export board"]) {
    assert(!labels.includes(label), label);
  }
  // Where the app can do none of them, the board's menu is the one it had.
  assertEquals(
    entryMenu(entry("board", "Planning"), { open: () => {}, rename: () => {}, remove: () => {} })
      .map((item) => item.label),
    ["Open", "Rename board", "", "Delete board"],
  );
});

Deno.test("moveEntries: each project but the one it is in; only a nested project may go to the top", () => {
  const move = () => {};
  const projects = [project("2@1", "Japan"), project("3@1", "Work")];
  const inJapan = { ...entry("board", "Planning"), parent: "2@1" };
  assertEquals(moveEntries(inJapan, { ...NO_HANDLERS, move, projects }).map((row) => row.label), [
    "Work",
  ]);
  // A board never has a row out of every project (ADR-0186); a nested project does.
  const nested = { ...project("6@1", "Food"), parent: "2@1" };
  assertEquals(moveEntries(nested, { ...NO_HANDLERS, move, projects }).map((row) => row.label), [
    "Top of the vault",
    "Work",
  ]);
  // A vault with no projects has nowhere to move a loose board: the kit draws it disabled.
  assertEquals(moveEntries(entry("board", "Planning"), { ...NO_HANDLERS, move, projects: [] }), []);
  // Names are shown as text, never read as markup or a prototype key.
  const hostile = [project("4@1", "<img src=x onerror=alert(1)>"), project("5@1", "__proto__")];
  assertEquals(
    moveEntries(entry("board", "Planning"), { ...NO_HANDLERS, move, projects: hostile })
      .map((row) => row.label),
    ["<img src=x onerror=alert(1)>", "__proto__"],
  );
});

Deno.test("starredFirst: starred boards come first, each group in its own order", () => {
  const boards = ["A", "B", "C", "D"].map((name, index) => ({
    ...entry("board", name),
    id: `${index + 1}@1`,
    ...(name === "B" || name === "D" ? { starred: true } : {}),
  }));
  assertEquals(starredFirst(boards).map((board) => board.name), ["B", "D", "A", "C"]);
  assertEquals(starredFirst([]), []);
});

Deno.test("exportCall: a board by its document, a project by its id, the vault by itself", () => {
  const board = entry("board", "Planning");
  assertEquals(exportCall({ kind: "board", entry: board }, "canvas", "C:/out"), {
    command: "app.board.export",
    input: { board: "01JB8Q00000000000000000BRD", format: "canvas", folder: "C:/out" },
  });
  assertEquals(exportCall({ kind: "project", entry: project("2@1", "Japan") }, "markdown", "D:/"), {
    command: "app.project.export",
    input: { project: "2@1", format: "markdown", folder: "D:/" },
  });
  assertEquals(exportCall({ kind: "vault" }, "canvas", "D:/")?.command, "app.vault.export");
  // A board whose document is unknown has nothing to write.
  assertEquals(
    exportCall({ kind: "board", entry: { ...board, documentId: null } }, "canvas", "D:/"),
    null,
  );
});

/**
 * The handlers every menu needs, doing nothing.
 */
const NO_HANDLERS = { open: () => {}, rename: () => {}, remove: () => {} };

Deno.test("copyCalls: a line's waypoints go with it, and a line without any adds none", () => {
  const blocks = [block("b1", null), block("b2", null)];
  const bent: SceneConnector = {
    id: "c1",
    from: "b1",
    to: "b2",
    label: "",
    waypoints: [{ x: 3, y: 4 }],
  };
  const calls = copyCalls(blocks, [bent, { id: "c2", from: "b1", to: "b2", label: "" }]);
  const links = calls.filter((call) => call.command === "board.connector.add");
  assertEquals(links[0]?.input["waypoints"], [{ x: 3, y: 4 }]);
  assertEquals(links[1]?.input["waypoints"], undefined);
});

/**
 * @module
 * An export asks the shell for its drive's free space before it writes (#1381): one that will not
 * fit is refused in the dialog with both sizes and nothing written, a drive that cannot be asked
 * lets it go on, and the names the export changed so every system accepts them come back with
 * what was written, under the names the worker wrote.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { NUMERIC_EDGES, present } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { ProtocolError } from "@notorious/protocol";
import { IOError, LimitExceededError, NotFoundError } from "@notorious/validation/errors";
import { AppCore } from "../src/appCore.ts";
import { type FolderDialogPort, NO_FOLDER_DIALOG } from "../src/folderDialogPort.ts";
import { freeSpaceOf, spaceRefusal, writtenRenames } from "../src/exportThread.ts";

/**
 * A dialog that cannot be shown and answers the free space as `freeSpace` does, recording each
 * folder it was asked about.
 */
function spaceDialog(freeSpace: (folder: string) => Promise<number | null>): {
  dialog: FolderDialogPort;
  asked: string[];
} {
  const asked: string[] = [];
  const dialog: FolderDialogPort = {
    ...NO_FOLDER_DIALOG,
    freeSpace: (folder) => {
      asked.push(folder);
      return freeSpace(folder);
    },
  };
  return { dialog, asked };
}

/**
 * A core with a vault holding a project, Work, with a board whose name Windows refuses and one it
 * accepts, and an empty folder outside the vault to export into.
 */
async function withVault(
  dialog: FolderDialogPort,
  run: (core: AppCore, out: string, project: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-export-space-" }));
  const out = join(root, "Exports");
  await Deno.mkdir(out);
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: root,
      folderDialog: dialog,
    },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "My vault", location: root });
    const project = present((await core.createProject("Work", null)).created, "Work");
    await core.createBoard("Q3: plan", project);
    await core.createBoard("Budget", project);
    await run(core, out, project);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The names in `folder`.
 */
async function namesIn(folder: string): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of Deno.readDir(folder)) names.push(entry.name);
  return names;
}

Deno.test("export space: a drive without the room is refused with both sizes, nothing written", async () => {
  const { dialog, asked } = spaceDialog(() => Promise.resolve(1_000));
  await withVault(dialog, async (core, out, project) => {
    const refused = await assertRejects(
      () => core.exportProject(project, "canvas", out),
      LimitExceededError,
      "The export needs 12 KB; the drive has 1000 bytes free",
    );
    assertEquals(refused.code, "export.no-space");
    assertEquals(asked, [out], "the chosen folder's drive is the one asked");
    assertEquals(await namesIn(out), [], "nothing was written, not even the project's folder");
    // The page reads the refusal as the core says it, for the dialog to show.
    await assertRejects(
      () => core.runCommand("app.vault.export", { format: "canvas", folder: out }),
      Error,
      "Free some space or choose another drive",
    );
  });
});

Deno.test("export space: a drive with the room is written, and a renamed board is listed", async () => {
  const { dialog } = spaceDialog(() => Promise.resolve(Number.MAX_SAFE_INTEGER));
  await withVault(dialog, async (core, out, project) => {
    const result = await core.exportProject(project, "canvas", out);
    assertEquals(result.written.toSorted(), ["Work/Budget.canvas", "Work/Q3 plan.canvas"]);
    assertEquals(result.renamed, [{ from: "Q3: plan", to: "Q3 plan.canvas" }]);
    // A second export into a fresh folder lists the same rename.
    const again = await core.exportProject(project, "canvas", out);
    assertEquals(again.renamed, [{ from: "Q3: plan", to: "Q3 plan.canvas" }]);
  });
});

Deno.test("export space: a drive that cannot be asked lets the export go on", async () => {
  for (
    const answer of [
      () => Promise.resolve(null),
      () => Promise.reject(new NotFoundError({ message: "the drive is gone" })),
      () => Promise.resolve(Number.NaN),
    ]
  ) {
    const { dialog } = spaceDialog(answer);
    await withVault(dialog, async (core, out, project) => {
      const result = await core.exportProject(project, "canvas", out);
      assertEquals(result.written.length, 2);
    });
  }
});

Deno.test("export space: one board named in the Save dialog lists no rename of its board's name", async () => {
  const { dialog } = spaceDialog(() => Promise.resolve(Number.MAX_SAFE_INTEGER));
  await withVault(dialog, async (core, out) => {
    const board = core.boards().find((entry) => entry.name === "Q3: plan")?.id ?? "";
    const typed = await core.runCommand("app.board.export", {
      board,
      format: "canvas",
      folder: out,
      fileName: "Quarter.canvas",
    });
    assertEquals(typed, { folder: out, written: ["Quarter.canvas"] });
    // With no name typed, the board's own name is made safe, and the change is listed.
    const named = await core.exportBoard(board, "canvas", out);
    assertEquals(named.renamed, [{ from: "Q3: plan", to: "Q3 plan.canvas" }]);
    // A file already there is numbered past by the worker, and listed by its number.
    const numbered = await core.exportBoard(board, "canvas", out);
    assertEquals(numbered.written, ["Q3 plan (2).canvas"]);
    assertEquals(numbered.renamed, [{ from: "Q3: plan", to: "Q3 plan (2).canvas" }]);
  });
});

Deno.test("freeSpaceOf: a whole count of bytes is kept; anything else, or a probe that fails, is not known", async () => {
  assertEquals(await freeSpaceOf("C:/x", () => Promise.resolve(0)), 0);
  assertEquals(await freeSpaceOf("C:/x", () => Promise.resolve(2 ** 40)), 2 ** 40);
  for (const value of NUMERIC_EDGES.filter((edge) => !Number.isSafeInteger(edge) || edge < 0)) {
    assertEquals(await freeSpaceOf("C:/x", () => Promise.resolve(value)), null, String(value));
  }
  const failing = () => Promise.reject(new IOError({ message: "the share is unreachable" }));
  assertEquals(await freeSpaceOf("C:/x", failing), null);
});

Deno.test("spaceRefusal: only the worker's no-space refusal becomes the export's refusal", () => {
  const cause = new LimitExceededError({
    code: "export.no-space",
    message: "The export needs 2 MB",
  });
  const wrapped = new ProtocolError("handler_failed", "The export needs 2 MB", { cause });
  const refused = present(spaceRefusal(wrapped), "the refusal");
  assertEquals(refused.code, "export.no-space");
  assertEquals(refused.message, "The export needs 2 MB");
  assertEquals(spaceRefusal(new ProtocolError("handler_failed", "Access is denied")), null);
  const other = new ProtocolError("handler_failed", "x", {
    cause: new LimitExceededError({ message: "x" }),
  });
  assertEquals(spaceRefusal(other), null);
  for (const value of [null, undefined, "export.no-space", { cause }]) {
    assertEquals(spaceRefusal(value), null, String(value));
  }
});

Deno.test("writtenRenames: each rename once, under the name written, and none for a file not written", () => {
  const sent = [{ name: "_CON.md" }, { name: "Plan.md" }, { name: "Work 2027/_AUX/Plan.canvas" }];
  const written = ["_CON (2).md", "Plan.md", "Work 2027 (3)/_AUX/Plan.canvas"];
  const renames = [
    { from: "CON", to: "_CON.md" },
    { from: "CON", to: "_CON.md" },
    { from: "Work: 2027", to: "Work 2027" },
    { from: "AUX", to: "_AUX" },
    { from: "Typed?", to: "Typed.canvas" },
  ];
  assertEquals(writtenRenames(renames, sent, written), [
    { from: "CON", to: "_CON (2).md" },
    { from: "Work: 2027", to: "Work 2027 (3)" },
    { from: "AUX", to: "_AUX" },
  ]);
  assertEquals(writtenRenames([], sent, written), []);
  // A worker that answered fewer names than it was sent keeps the planned name.
  assertEquals(writtenRenames([{ from: "CON", to: "_CON.md" }], sent, []), [
    { from: "CON", to: "_CON.md" },
  ]);
  assert(writtenRenames([{ from: "__proto__", to: "constructor" }], sent, written).length === 0);
});

/**
 * @module
 * The core makes a vault, opens one or writes an export only in a folder the person chose
 * (ADR-0170, #801): one they chose in the system's own dialog this run, the default location or
 * a folder inside it, or a vault this computer knows. Any other folder the page names opens the
 * system's dialog at it for the person to confirm, and the folder they choose there is the one
 * used; canceling refuses with `not_chosen`. Where there is no dialog, a named folder is taken
 * as it is. Boundary: a folder inside the default location, a save dialog's folder, a folder
 * that does not exist yet. Hostile: a path that climbs out of a chosen folder, prototype words
 * as folders, a page naming folders over and over.
 */
import { boardInProject } from "./projectKit.ts";
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { FolderRefusal } from "../src/vaultStatus.ts";
import type { FolderChoice, FolderDialogPort } from "../src/folderDialogPort.ts";

/**
 * A dialog that is available, notes each folder request, and answers `answer(request)`.
 */
function dialogAnswering(answer: (request: FolderChoice) => string | null) {
  const asked: FolderChoice[] = [];
  const dialog: FolderDialogPort = {
    available: true,
    show: () => Promise.resolve(true),
    choose: (request) => {
      asked.push(request);
      return Promise.resolve(answer(request));
    },
    save: (request) => Promise.resolve(join(request.startIn ?? "", request.fileName)),
  };
  return { dialog, asked };
}

/**
 * Runs `run` with a core whose default location is `root/Documents`, its dialog `dialog`, and
 * a folder `elsewhere` outside the default location; everything is removed afterwards.
 */
async function withCore(
  dialog: FolderDialogPort,
  run: (core: AppCore, root: string, elsewhere: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-chosen-" }));
  const elsewhere = join(root, "Elsewhere");
  await Deno.mkdir(elsewhere);
  const core = await AppCore.start(
    {
      appState: new MemoryAppState(),
      person: "Sam",
      defaultLocation: join(root, "Documents"),
      folderDialog: dialog,
    },
    () => newId(),
  );
  try {
    await run(core, root, elsewhere);
  } finally {
    await core.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * Whether a folder holds anything.
 */
async function holdsAnything(folder: string): Promise<boolean> {
  for await (const _entry of Deno.readDir(folder)) return true;
  return false;
}

Deno.test("chosen folders: the default location needs no confirming", async () => {
  const { dialog, asked } = dialogAnswering(() => null);
  await withCore(dialog, async (core, root) => {
    await core.createVault("Trip", join(root, "Documents"));
    await core.createVault("Work", join(root, "Documents", "Inside"));
    assertEquals(asked, []);
    // A vault this computer knows opens without asking.
    const known = (await core.snapshot()).vault?.path ?? "";
    await core.openVault(known);
    assertEquals(asked, []);
  });
});

Deno.test("chosen folders: a folder the page names is confirmed in the system's dialog (#801)", async () => {
  const { dialog, asked } = dialogAnswering((request) => request.startIn);
  await withCore(dialog, async (core, _root, elsewhere) => {
    await core.createVault("Trip", elsewhere);
    assertEquals(asked, [{ title: "Choose where to make the vault", startIn: elsewhere }]);
    // Chosen once, the folder is the person's for the rest of the run.
    await core.createVault("Work", elsewhere);
    assertEquals(asked.length, 1);
  });
});

Deno.test("chosen folders: canceling the dialog refuses the folder and writes nothing", async () => {
  const { dialog } = dialogAnswering(() => null);
  await withCore(dialog, async (core, _root, elsewhere) => {
    const refusal = await assertRejects(() => core.createVault("Trip", elsewhere), FolderRefusal);
    assertEquals(refusal.problem, "not_chosen");
    assertEquals(await holdsAnything(elsewhere), false);
    await assertRejects(() => core.openVault(elsewhere), FolderRefusal, "Choose the folder");
  });
});

Deno.test("chosen folders: the folder the person picks instead is the one used", async () => {
  let picked = "";
  const { dialog } = dialogAnswering(() => picked);
  await withCore(dialog, async (core, root, elsewhere) => {
    picked = join(root, "Picked");
    await Deno.mkdir(picked);
    await core.createVault("Trip", elsewhere);
    assertEquals((await core.snapshot()).vault?.path, join(picked, "Trip"));
    assertEquals(await holdsAnything(elsewhere), false);
  });
});

Deno.test("chosen folders: boundary: folders from the folder and save dialogs are the person's", async () => {
  let picked = "";
  const { dialog, asked } = dialogAnswering(() => picked);
  await withCore(dialog, async (core, root, elsewhere) => {
    picked = elsewhere;
    assertEquals(await core.chooseFolder({ title: "Export", startIn: null }), elsewhere);
    await core.createVault("Trip", join(root, "Documents"));
    const board = (await boardInProject(core, "Plan")).board ?? "";
    await core.exportBoard(board, "canvas", elsewhere);
    // The save dialog's folder too.
    const saved = join(root, "Saved");
    await Deno.mkdir(saved);
    await core.chooseSaveFile({
      title: "Export",
      startIn: saved,
      fileName: "Plan.canvas",
      extension: "canvas",
      typeName: "Canvas",
    });
    await core.exportBoard(board, "canvas", saved, "Plan.canvas");
    assertEquals(asked.length, 1, "only the folder dialog the page opened");
  });
});

Deno.test("chosen folders: hostile: climbing out of a chosen folder is a new folder to confirm", async () => {
  const { dialog, asked } = dialogAnswering(() => null);
  await withCore(dialog, async (core, root) => {
    const climbing = join(root, "Documents", "..", "Elsewhere");
    await assertRejects(() => core.createVault("Trip", climbing), FolderRefusal);
    assertEquals(asked.length, 1);
    await expectPrototypeUntouched(async () => {
      for (const word of PROTOTYPE_WORDS) {
        await assertRejects(() => core.createVault("Trip", join(root, word)), FolderRefusal);
      }
    });
    assertEquals(asked.length, 1 + PROTOTYPE_WORDS.length, "each one asked, none taken");
    for (const word of PROTOTYPE_WORDS) {
      const made = await Deno.stat(join(root, word)).then(() => true, () => false);
      assert(!made, word);
    }
  });
});

Deno.test("chosen folders: with no dialog, a named folder is taken as it is", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-chosen-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  try {
    await core.createVault("Trip", join(root, "Elsewhere"));
    assertEquals((await core.snapshot()).vault?.path, join(root, "Elsewhere", "Trip"));
  } finally {
    await core.close().catch(() => {});
    await Deno.remove(root, { recursive: true });
  }
});

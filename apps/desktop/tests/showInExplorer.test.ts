/**
 * Show in File Explorer (#245): the core opens Explorer only on the open vault and what is in
 * it, a recent vault's folder, and what an export wrote this session, and refuses anything
 * else by name before a worker is started. The vault and the export folder are outside the default
 * location, so the person confirms each in the folder dialog first (ADR-0170).
 */
import { runBoardCommand } from "./projectKit.ts";
import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore, type FolderChoice } from "@notorious/core";
import { openVaultOf } from "@notorious/core/testing";
import { EXPORT_RESULT } from "@notorious/protocol";
import { FolderDialog } from "../dialogThread.ts";
import { removeWithRetry } from "#test-kit";

/**
 * A folder dialog that records what it was asked to show instead of starting a worker, and
 * confirms the folder it is opened at, as the person choosing it there would.
 */
class RecordingDialog extends FolderDialog {
  readonly shown: string[] = [];

  constructor() {
    super(true, () => Promise.reject(new Error("no worker in this test")));
  }

  override choose(request: FolderChoice): Promise<string | null> {
    return Promise.resolve(request.startIn);
  }

  override show(path: string): Promise<boolean> {
    this.shown.push(path);
    return Promise.resolve(true);
  }
}

/**
 * A core with a vault open in a fresh temporary folder, closed and removed after `run`.
 */
async function withCore(
  run: (core: AppCore, dialog: RecordingDialog, root: string, vault: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-explorer-" }));
  const dialog = new RecordingDialog();
  const options = {
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    folderDialog: dialog,
  };
  const core = await AppCore.start(options, () => newId());
  try {
    const made = await core.runCommand("app.vault.create", { name: "My vault", location: root });
    await run(core, dialog, root, openVaultOf(made).path);
  } finally {
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("explorer: the open vault and anything inside it are shown", async () => {
  await withCore(async (core, dialog, _root, vault) => {
    const file = join(vault, "docs", "01J", "changes", "000001.chg");
    assertEquals(await core.runCommand("app.folder.show", { path: vault }), { shown: true });
    assertEquals(await core.runCommand("app.folder.show", { path: file }), { shown: true });
    assertEquals(dialog.shown, [vault, file]);
  });
});

Deno.test("explorer: a recent vault's folder is shown, but not what is beside it", async () => {
  await withCore(async (core, dialog, root, first) => {
    await core.runCommand("app.vault.create", { name: "Work", location: root });
    assertEquals(await core.runCommand("app.folder.show", { path: first }), { shown: true });
    await assertRejects(
      () => core.runCommand("app.folder.show", { path: join(root, "Documents") }),
      Error,
      "only its vaults",
    );
    assertEquals(dialog.shown, [first]);
  });
});

Deno.test("explorer: paths escaping the vault, look-alikes and other places are refused", async () => {
  await withCore(async (core, dialog, root, vault) => {
    const hostile = [
      join(vault, "..", "..", "Windows"),
      `${vault}..`,
      `${vault} copy`,
      vault.replace("My vault", "My vau\u200blt"),
      vault.replace("a", "\u0430"),
      "C:\\Windows\\System32",
      join(root, "Documents"),
      "relative",
    ];
    for (const path of hostile) {
      await assertRejects(() => core.runCommand("app.folder.show", { path }), Error);
    }
    await assertRejects(() => core.runCommand("app.folder.show", { path: 3 }));
    await assertRejects(() => core.runCommand("app.folder.show", { path: vault, extra: 1 }));
    assertEquals(dialog.shown, []);
  });
});

Deno.test("explorer: what an export wrote is shown once it is written", async () => {
  await withCore(async (core, dialog, root) => {
    const exports = join(root, "Exports");
    await Deno.mkdir(exports);
    await runBoardCommand(core, { name: "Budget" });
    // Before anything is written there, the folder is nobody's to show.
    await assertRejects(() => core.runCommand("app.folder.show", { path: exports }));
    const result = await core.runCommand("app.vault.export", { format: "canvas", folder: exports });
    const { folder, written } = EXPORT_RESULT.read(result, "export");
    const top = join(folder, written[0]?.split("/")[0] ?? "");
    assertEquals(await core.runCommand("app.folder.show", { path: top }), { shown: true });
    await assertRejects(() => core.runCommand("app.folder.show", { path: join(folder, "..") }));
    assertEquals(dialog.shown, [top]);
  });
});

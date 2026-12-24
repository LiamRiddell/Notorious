import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { present, removeWithRetry } from "#test-kit";
import {
  type CorePaths,
  EXPORT_THREAD,
  THREAD_SPECIFICATIONS,
  type ThreadSpecification,
  workerOptions,
} from "../src/threads.ts";

const VAULT_IO = present(THREAD_SPECIFICATIONS.find((thread) => thread.role === "vault-io"));
const BOARD = present(THREAD_SPECIFICATIONS.find((thread) => thread.role === "board"));
const PROBE = new URL("./fixtures/probeWorker.ts", import.meta.url);

async function probe(
  specification: ThreadSpecification,
  paths: CorePaths,
  operation: "read" | "write",
  path: string,
): Promise<string> {
  const worker = new Worker(PROBE, workerOptions({ ...specification, module: PROBE }, paths));
  try {
    return await new Promise<string>((resolve) => {
      worker.onmessage = (event) => resolve(String(event.data));
      worker.postMessage({ operation, path });
    });
  } finally {
    worker.terminate();
  }
}

async function withVault(run: (paths: CorePaths, root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-layer2-" }));
  const paths = { vault: join(root, "vault"), searchIndex: join(root, "search") };
  await Deno.mkdir(paths.vault);
  await Deno.mkdir(paths.searchIndex);
  await Deno.mkdir(join(root, "outside"));
  await Deno.writeTextFile(join(root, "outside", "secret.txt"), "secret");
  await Deno.writeTextFile(join(paths.vault, "note.txt"), "note");
  try {
    await run(paths, root);
  } finally {
    await removeWithRetry(root);
  }
}

Deno.test("layer 2: the vault I/O worker may read and write its vault and nothing else", async () => {
  await withVault(async (paths, root) => {
    assertEquals(await probe(VAULT_IO, paths, "read", join(paths.vault, "note.txt")), "allowed");
    assertEquals(await probe(VAULT_IO, paths, "write", join(paths.vault, "new.txt")), "allowed");
    assertEquals(
      await probe(VAULT_IO, paths, "read", join(root, "outside", "secret.txt")),
      "denied",
    );
    assertEquals(await probe(VAULT_IO, paths, "write", join(root, "outside", "x.txt")), "denied");
    assertEquals(
      await probe(VAULT_IO, paths, "read", join(paths.vault, "..", "outside", "secret.txt")),
      "denied",
    );
    assertEquals(await probe(VAULT_IO, paths, "read", join(paths.searchIndex, "x")), "denied");
    assertEquals(await probe(VAULT_IO, paths, "read", "/etc/hostname"), "denied");
  });
});

Deno.test("layer 2: a board worker cannot read or write the vault at all", async () => {
  await withVault(async (paths) => {
    assertEquals(await probe(BOARD, paths, "read", join(paths.vault, "note.txt")), "denied");
    assertEquals(await probe(BOARD, paths, "write", join(paths.vault, "new.txt")), "denied");
  });
});

Deno.test("layer 2 with a link inside the vault leading out: recorded so layer 1 must cover it", async () => {
  await withVault(async (paths, root) => {
    await Deno.symlink(join(root, "outside", "secret.txt"), join(paths.vault, "leak.txt"));
    const result = await probe(VAULT_IO, paths, "read", join(paths.vault, "leak.txt"));
    // Deno checks the path as written, not where a link leads, so this read is allowed by
    // layer 2. LocalFolderStorage (layer 1) refuses it; see storage-local's localFolderFence.test.ts.
    // If Deno starts resolving links for permission checks, this becomes "denied" and the plan page
    // is updated.
    assertEquals(result, "allowed");
  });
});

Deno.test("layer 2: an export worker may write only its chosen folder, never a vault beside it", async () => {
  await withVault(async (paths, root) => {
    const chosen = join(root, "outside");
    const fenced = { ...paths, exportFolder: chosen };
    assertEquals(
      await probe(EXPORT_THREAD, fenced, "write", join(chosen, "board.canvas")),
      "allowed",
    );
    assertEquals(await probe(EXPORT_THREAD, fenced, "write", join(paths.vault, "x.md")), "denied");
    assertEquals(
      await probe(EXPORT_THREAD, fenced, "read", join(paths.vault, "note.txt")),
      "denied",
    );
    assertEquals(
      await probe(EXPORT_THREAD, fenced, "write", join(chosen, "..", "vault", "x.md")),
      "denied",
    );
    assertEquals(await probe(EXPORT_THREAD, paths, "write", join(chosen, "x.md")), "denied");
  });
});

Deno.test("layer 2: an export worker reaches a vault inside its chosen folder, as the pages say (#4249)", async () => {
  await withVault(async (paths, root) => {
    // The ordinary case: an export to Documents, with the vault in Documents\Notorious.
    const fenced = { ...paths, exportFolder: root };
    assertEquals(
      await probe(EXPORT_THREAD, fenced, "read", join(paths.vault, "note.txt")),
      "allowed",
    );
    assertEquals(await probe(EXPORT_THREAD, fenced, "write", join(paths.vault, "x.md")), "allowed");
    // When the worker is given less, this fails, and the pages that name the reach change with it.
    assertEquals(
      await probe(EXPORT_THREAD, fenced, "read", join(root, "..", "outside.txt")),
      "denied",
    );
  });
});

Deno.test("layer 2: a vault worker may write its own journal folder, not another vault's", async () => {
  await withVault(async (paths, root) => {
    const own = join(root, "app data", "journal", "01JB8Q00000000000000000VLT");
    const other = join(root, "app data", "journal", "01JB8Q00000000000000000XYZ");
    await Deno.mkdir(own, { recursive: true });
    await Deno.mkdir(other, { recursive: true });
    const journaled = { ...paths, journal: own };
    assertEquals(await probe(VAULT_IO, journaled, "write", join(own, "board.journal")), "allowed");
    assertEquals(await probe(VAULT_IO, journaled, "write", join(other, "board.journal")), "denied");
    assertEquals(await probe(VAULT_IO, journaled, "read", join(root, "app data")), "denied");
    // Without a journal folder, the worker is fenced to its vault alone, as before.
    assertEquals(await probe(VAULT_IO, paths, "write", join(own, "board.journal")), "denied");
  });
});

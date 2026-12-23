import { storageConformance } from "@notorious/storage/conformance";
import { join } from "@std/path";
import { LocalFolderStorage } from "../module.ts";
import { removeWithRetry, renameWithRetry } from "#test-kit";

/**
 * A fresh vault folder in a temporary folder of its own, whose disk fills up when asked: the
 * next write puts down half its bytes and then fails as Windows does when a drive is full.
 */
storageConformance("LocalFolderStorage", async ({ maxFileBytes }) => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-storage-" }));
  const folder = join(root, "vault");
  await Deno.mkdir(folder);
  let full = false;
  const storage = await LocalFolderStorage.open(folder, {
    maxFileBytes,
    write: async (file, bytes) => {
      if (!full) return await file.write(bytes);
      await file.write(bytes.subarray(0, Math.floor(bytes.byteLength / 2)));
      throw new Error("There is not enough space on the disk. (os error 112)");
    },
  });
  return {
    storage,
    fillUp: () => {
      full = true;
    },
    takeAway: () => renameWithRetry(folder, join(root, "moved")),
    close: () => removeWithRetry(root),
  };
});

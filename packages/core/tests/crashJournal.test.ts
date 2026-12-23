/**
 * Nothing is lost when the app crashes (#268): a run that exits mid-burst, before the
 * half-second save, leaves every change in the crash journal, and the next start reads it back.
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { KvAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { removeWithRetry } from "#test-kit";

const CRASH = new URL("./fixtures/crashMidBurst.ts", import.meta.url);

Deno.test("journal: killing the whole app mid-burst and reopening loses nothing", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-crash-app-" }));
  const data = join(root, "app data");
  const location = join(root, "Documents");
  try {
    const run = await new Deno.Command(Deno.execPath(), {
      args: ["run", "--allow-read", "--allow-write", "--allow-env", CRASH.href, data, location],
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(run.code, 3, new TextDecoder().decode(run.stderr));
    // The run prints its board, then the next start opens the same app data.
    const board = new TextDecoder().decode(run.stdout).trim().split("\n").at(-1) ?? "";
    const appState = await KvAppState.open(data);
    const core = await AppCore.start(
      {
        appState,
        person: "Sam",
        defaultLocation: location,
        journalFolder: join(data, "journal"),
      },
      () => newId(),
    );
    try {
      assertEquals(await core.reopenLast(), true);
      const blocks = (await core.openBoard(board)).blocks.map((block) => block.id).sort();
      assertEquals(blocks, Array.from({ length: 20 }, (_, index) => `n${index}`).sort());
      assertEquals((await core.snapshot()).crash !== null, true, "the crash is reported too");
    } finally {
      await core.close();
      appState.close?.();
    }
  } finally {
    await removeWithRetry(root);
  }
});

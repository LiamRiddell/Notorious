/**
 * After a crash and after the app data folder is lost (#247): a session that ended without a
 * clean exit is reported once at the next start, and a first run that finds a vault where
 * onboarding puts the first one says the app data was lost, not the vaults.
 */
import { assertEquals } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { FIRST_VAULT_NAME, SESSION_SETTING } from "../src/appCoreTypes.ts";
import { readCrash } from "../src/lastSession.ts";

/**
 * Starts a core on `appState` with its default location in `root`, and closes it after `run`.
 */
async function withCore(
  appState: MemoryAppState,
  root: string,
  run: (core: AppCore) => Promise<void>,
  development = false,
): Promise<void> {
  const options = {
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    ...(development ? { development: true } : {}),
  };
  const core = await AppCore.start(options, () => newId());
  try {
    await run(core);
  } finally {
    await core.close();
  }
}

Deno.test("crash: a clean exit leaves no marker, so the next start reports nothing", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-crash-" });
  const appState = new MemoryAppState();
  try {
    await withCore(appState, root, async (core) => {
      assertEquals((await core.snapshot()).crash, null);
      assertEquals(typeof await appState.getSetting(SESSION_SETTING), "string");
    });
    assertEquals(await appState.getSetting(SESSION_SETTING), null);
    await withCore(appState, root, async (core) => {
      assertEquals((await core.snapshot()).crash, null);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("crash: a session that ended without a clean exit is reported at the next start", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-crash-" });
  const appState = new MemoryAppState();
  try {
    // The marker a killed process leaves behind.
    await appState.setSetting(SESSION_SETTING, "2026-10-06T09:00:00.000Z");
    await withCore(appState, root, async (core) => {
      assertEquals((await core.snapshot()).crash, { startedAt: "2026-10-06T09:00:00.000Z" });
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("crash: once the person has seen the notice, a reloaded page is not told again", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-crash-" });
  const appState = new MemoryAppState();
  try {
    await appState.setSetting(SESSION_SETTING, "2026-10-06T09:00:00.000Z");
    await withCore(appState, root, async (core) => {
      const seen = await core.runCommand("app.crash.seen", {});
      assertEquals(Reflect.get(Object(seen), "crash"), null);
      assertEquals((await core.snapshot()).crash, null);
      // Seen twice is still seen; this session's own marker stays until it exits cleanly.
      await core.runCommand("app.crash.seen", {});
      assertEquals(typeof await appState.getSetting(SESSION_SETTING), "string");
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("crash: a development run leaves no marker, so killing it is no crash", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-crash-" });
  const appState = new MemoryAppState();
  try {
    // The last run as built crashed: a development run still reports it.
    await appState.setSetting(SESSION_SETTING, "2026-10-06T09:00:00.000Z");
    await withCore(appState, root, async (core) => {
      assertEquals((await core.snapshot()).crash, { startedAt: "2026-10-06T09:00:00.000Z" });
      // While it runs it holds no marker, so ending it without close() leaves none behind.
      assertEquals(await appState.getSetting(SESSION_SETTING), null);
      // The next start, here before the first has closed as a killed run never does, is clean.
      await withCore(appState, root, async (next) => {
        assertEquals((await next.snapshot()).crash, null);
      });
    }, true);
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("crash: a last session Windows closed (Alt+F4) is no crash; the next real one is", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-crash-" });
  const appState = new MemoryAppState();
  const start = (lastClosedByWindows: boolean) =>
    AppCore.start(
      {
        appState,
        person: "Sam",
        defaultLocation: join(root, "Documents"),
        ...(lastClosedByWindows ? { lastClosedByWindows: true } : {}),
      },
      () => newId(),
    );
  try {
    await appState.setSetting(SESSION_SETTING, "2026-10-06T09:00:00.000Z");
    const afterClose = await start(true);
    assertEquals((await afterClose.snapshot()).crash, null);
    // This session runs with its own marker, and ends without a clean exit.
    assertEquals(typeof await appState.getSetting(SESSION_SETTING), "string");
    const afterCrash = await start(false);
    assertEquals(typeof (await afterCrash.snapshot()).crash?.startedAt, "string");
    await afterCrash.close();
    await afterClose.close();
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("crash: an unreadable marker reads as no crash", () => {
  for (const value of [null, 3, true, "", "yesterday", "x".repeat(41), ...PROTOTYPE_WORDS]) {
    assertEquals(readCrash(value), null);
  }
  assertEquals(readCrash("2026-10-06T09:00:00.000Z"), { startedAt: "2026-10-06T09:00:00.000Z" });
});

Deno.test("lost app data: a vault where onboarding puts the first one is offered", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-lost-" });
  try {
    const folder = join(root, "Documents", FIRST_VAULT_NAME);
    await Deno.mkdir(folder, { recursive: true });
    await Deno.writeTextFile(join(folder, "notorious.json"), "{}");
    const appState = new MemoryAppState();
    await withCore(appState, root, async (core) => {
      assertEquals((await core.snapshot()).lostVault, folder);
    });
    // Once the app has state again, it is no longer a first run.
    await withCore(appState, root, async (core) => {
      assertEquals((await core.snapshot()).lostVault, null);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("lost app data: a true first run, or a folder posing as the manifest, offers nothing", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-lost-" });
  try {
    await withCore(new MemoryAppState(), root, async (core) => {
      assertEquals((await core.snapshot()).lostVault, null);
    });
    await Deno.mkdir(join(root, "Documents", FIRST_VAULT_NAME, "notorious.json"), {
      recursive: true,
    });
    await withCore(new MemoryAppState(), root, async (core) => {
      assertEquals((await core.snapshot()).lostVault, null);
    });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

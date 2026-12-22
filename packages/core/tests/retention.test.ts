/**
 * The vault's retention setting through the core (#352): the person sets it with
 * `app.vault.retention`, the app snapshot shows it, another device opening the vault reads the
 * same one, and an agent cannot shorten it.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";

/**
 * A core with one vault open, in a temporary folder removed after `run`.
 */
async function withVault(
  run: (core: AppCore, path: string, root: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-retention-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  try {
    await core.runCommand("app.vault.create", { name: "Research", location: root });
    const path = (await core.snapshot()).vault?.path ?? "";
    await run(core, path, root);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * The retention a fresh core reads from the vault in `path`, as another device would.
 */
async function retentionOnDisk(root: string, path: string): Promise<string | undefined> {
  const reader = await AppCore.start(
    { appState: new MemoryAppState(), person: "Reader", defaultLocation: root },
    () => newId(),
  );
  try {
    await reader.runCommand("app.vault.open", { path });
    return (await reader.snapshot()).vault?.retention;
  } finally {
    await reader.close();
  }
}

Deno.test("retention: a new vault keeps 30 days, and the person's choice is saved in it", async () => {
  await withVault(async (core, path, root) => {
    assertEquals((await core.snapshot()).vault?.retention, "30d");
    const answer = await core.runCommand("app.vault.retention", { retention: "90d" });
    assertEquals(Reflect.get(Object(Reflect.get(Object(answer), "vault")), "retention"), "90d");
    assertEquals((await core.snapshot()).vault?.retention, "90d");
    // Another device opening the vault from its folder reads the same setting.
    await core.close();
    assertEquals(await retentionOnDisk(root, path), "90d");
  });
});

Deno.test("retention: an agent cannot change how long history is kept", async () => {
  await withVault(async (core) => {
    const vault = (await core.snapshot()).vault?.id ?? null;
    await assertRejects(
      () => core.runAgentCommand("app.vault.retention", { retention: "7d" }, vault),
      Error,
      "not a vault command",
    );
    assertEquals((await core.snapshot()).vault?.retention, "30d");
  });
});

Deno.test("retention: hostile choices are refused and leave the setting as it was", async () => {
  await withVault(async (core) => {
    await core.runCommand("app.vault.retention", { retention: "7d" });
    await expectPrototypeUntouched(async () => {
      for (const retention of [...PROTOTYPE_WORDS, "1d", "30D", 30, null, "", "forever "]) {
        await assertRejects(() => core.runCommand("app.vault.retention", { retention }));
      }
      await assertRejects(() => core.runCommand("app.vault.retention", {}));
      await assertRejects(() => core.setRetention("365d"), Error, "7d, 30d, 90d or forever");
    });
    assertEquals((await core.snapshot()).vault?.retention, "7d");
  });
});

Deno.test("retention: with no vault open, setting it is refused", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-retention-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "x") },
    () => newId(),
  );
  try {
    await assertRejects(() => core.runCommand("app.vault.retention", { retention: "7d" }));
    assertEquals((await core.snapshot()).vault, null);
  } finally {
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

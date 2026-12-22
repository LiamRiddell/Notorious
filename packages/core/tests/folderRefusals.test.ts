/**
 * What the core says about a folder chosen for a vault (S-FOLDER-PICK): a plain folder is not a
 * vault, Locate finding another vault is the wrong one and changes nothing, and a new vault
 * inside another vault is refused, each with its problem for the page.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { present } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { AppCore } from "../src/appCore.ts";
import { FolderRefusal } from "../src/vaultStatus.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { send } from "../testing.ts";

/**
 * A core with two vaults made, Work open, in a fresh folder.
 */
async function withVaults(
  run: (core: AppCore, bridge: PageBridge, root: string, archive: string) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-folders-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    const archive = present((await core.createVault("Archive", root)).vault, "Archive").id;
    await core.createVault("Work", root);
    await run(core, bridge, root, archive);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("folders: a plain folder is not a vault, and the bridge names the problem", async () => {
  await withVaults(async (core, bridge, root) => {
    const plain = join(root, "Photos");
    await Deno.mkdir(plain);
    await assertRejects(() => core.openVault(plain), FolderRefusal, "isn't a Notorious vault");
    const reply = await send(bridge, {
      type: "command.run",
      command: "app.vault.open",
      input: { path: plain },
    });
    assert(!reply.ok);
    assertEquals(reply.error.problem, "not_a_vault");
    assertEquals(reply.error.code, "refused");
    assertEquals((await core.snapshot()).vault?.name, "Work", "the open vault is unchanged");
  });
});

Deno.test("folders: Locate refuses another vault's folder, and nothing changes", async () => {
  await withVaults(async (core, _bridge, root, archive) => {
    const error = await assertRejects(
      () => core.openVault(join(root, "Work"), archive),
      FolderRefusal,
      "This is the vault Work, not Archive",
    );
    assertEquals(error.problem, "wrong_vault");
    assertEquals((await core.snapshot()).vault?.name, "Work");
    // The right folder opens.
    assertEquals((await core.openVault(join(root, "Archive"), archive)).vault?.name, "Archive");
  });
});

Deno.test("folders: a new vault inside another vault is refused by that vault's name", async () => {
  await withVaults(async (core, bridge, root) => {
    await assertRejects(
      () => core.createVault("Nested", join(root, "Work", "inside")),
      FolderRefusal,
      "inside the vault Work",
    );
    const reply = await send(bridge, {
      type: "command.run",
      command: "app.vault.create",
      input: { name: "Nested", location: join(root, "Archive") },
    });
    assert(!reply.ok);
    assertEquals(reply.error.problem, "inside_vault");
  });
});

Deno.test("folders: an expected vault id that is not one is refused before anything opens", async () => {
  await withVaults(async (_core, bridge, root) => {
    for (const expect of ["", "../x", "a".repeat(26), "__proto__"]) {
      const reply = await send(bridge, {
        type: "command.run",
        command: "app.vault.open",
        input: { path: join(root, "Work"), expect },
      });
      assertEquals(reply.ok, false, expect);
    }
  });
});

/**
 * @module
 * The encryption plugin's switch never weakens an encrypted vault (ADR-0362, ADR-0398), through a
 * real core of the public build composed as the app composes it, with a stand-in key store (never a
 * real key store, key or vault). With the plugin on, encrypting runs the plugin's command and the
 * core seals every file. While an encrypted vault is open, nothing turns the plugin off: Labs'
 * switch, the developer's `NOTORIOUS_PLUGINS=-encryption` or an agent through the MCP gateway. A
 * build composed without the plugin package opens an encrypted vault, reads and writes it sealed,
 * refuses only Encrypt, keeps a locked vault locked until its key is given, and carries on a
 * conversion a crash cut off. No plaintext is left in the vault, its journal or its search index,
 * and no key reaches the log, the page's snapshot or an error's message or context.
 */
import { assert, assertEquals, assertFalse, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { decodeBase64Url, encodeBase64Url } from "@std/encoding";
import { inProcessPair } from "@notorious/protocol";
import { createRegistry } from "@notorious/commands";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { AppCore, type SecretPort } from "@notorious/core";
import { MemoryAppState, newId, VaultService } from "@notorious/vault";
import { IOError, isNotoriousError, toWire } from "@notorious/validation/errors";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";
import { removeWithRetry } from "#test-kit";

const REPLICA = "01JB8Q00000000000000000AAA";
/**
 * Words that must never be readable in any file once the vault is encrypted.
 */
const WORDS = "Zanzibar harbor plans";
/**
 * The plugin packages of a build that leaves the encryption plugin's package out.
 */
const WITHOUT_ENCRYPTION = CORE_PLUGIN_PACKAGES.filter((plugin) => plugin.plugin !== "encryption");

/**
 * A stand-in key store over a map, recording every secret it was handed. With `careless`, every
 * put is refused with words that repeat the secret, as a careless store might.
 */
function standInStore(careless = false) {
  const kept = new Map<string, string>();
  const handed: string[] = [];
  const port: SecretPort = {
    available: true,
    put: (target, secret) => {
      handed.push(secret);
      if (careless) {
        return Promise.reject(new IOError({ message: `refused ${secret}`, part: "shell" }));
      }
      kept.set(target, secret);
      return Promise.resolve();
    },
    get: (target) => Promise.resolve(kept.get(target) ?? null),
    remove: (target) => {
      kept.delete(target);
      return Promise.resolve();
    },
  };
  return { port, kept, handed };
}

/**
 * How a test's core is built: its plugin packages and the developer's environment value.
 */
interface Build {
  readonly packages: typeof CORE_PLUGIN_PACKAGES;
  readonly environment?: string;
}

const COMPOSED: Build = { packages: CORE_PLUGIN_PACKAGES };

/**
 * A public-build core in `root` over `state` and the key store `secrets`, built as `build` says.
 */
function startCore(
  root: string,
  state: MemoryAppState,
  secrets: SecretPort,
  build: Build = COMPOSED,
): Promise<AppCore> {
  return AppCore.start({
    appState: state,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "journal"),
    searchFolder: join(root, "search"),
    secrets,
    pluginDefaults: "public",
    pluginCommands: build.packages,
    ...(build.environment === undefined ? {} : { plugins: build.environment }),
  }, () => newId());
}

/**
 * A folder of the test's own, with every line the log is given, removed after `run`.
 */
async function withRoot(run: (root: string, logged: string[]) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-encrypt-plugin-" }));
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  try {
    await run(root, logged);
  } finally {
    unroute();
    await removeWithRetry(root);
  }
}

/**
 * Every file under `folder`, as a path from it; none for a folder that is not there.
 */
async function filesUnder(folder: string, prefix = ""): Promise<string[]> {
  const found: string[] = [];
  const here = join(folder, prefix);
  if (!await Deno.stat(here).then(() => true, () => false)) return found;
  for await (const entry of Deno.readDir(here)) {
    const path = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory) found.push(...await filesUnder(folder, path));
    else found.push(path);
  }
  return found.sort();
}

/**
 * The files of `folder` whose bytes hold any of `secrets` as text.
 */
async function filesHolding(folder: string, secrets: readonly string[]): Promise<string[]> {
  const holding: string[] = [];
  for (const path of await filesUnder(folder)) {
    const text = new TextDecoder("latin1").decode(await Deno.readFile(join(folder, path)));
    if (secrets.some((secret) => text.includes(secret))) holding.push(path);
  }
  return holding;
}

/**
 * The vault's files that are not sealed: every one but its manifest starts with the sealed mark.
 */
async function plainFiles(folder: string): Promise<string[]> {
  const plain: string[] = [];
  for (const path of await filesUnder(folder)) {
    if (path === "notorious.json") continue;
    const bytes = await Deno.readFile(join(folder, path));
    if (new TextDecoder("latin1").decode(bytes.subarray(0, 4)) !== "NTSE") plain.push(path);
  }
  return plain;
}

/**
 * Proves nothing of the vault in `root` is readable: every vault file sealed, and the words in no
 * file of the vault, its journal or its search index.
 */
async function assertNoPlaintext(root: string, folder: string): Promise<void> {
  assertEquals(await plainFiles(folder), [], "every file of the vault is sealed");
  for (const where of [folder, join(root, "journal"), join(root, "search")]) {
    assertEquals(await filesHolding(where, WORDS.split(" ")), [], `${where} shows a word`);
  }
}

/**
 * Waits until the open vault's encryption is `encrypted` and nothing runs, or fails.
 */
async function untilEncrypted(core: AppCore): Promise<void> {
  for (let tries = 0; tries < 600; tries++) {
    const shown = (await core.snapshot()).encryption;
    if (shown?.state === "encrypted" && !shown.running) return;
    if (shown?.failed === true) throw new RangeError("the conversion stopped");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new RangeError("the vault never finished encrypting");
}

/**
 * Makes a plain vault holding `WORDS` as a project and a board, and answers its folder and id.
 */
async function plainVault(core: AppCore, root: string) {
  const shown = await core.createVault("Plans", join(root, "Documents"));
  const project = (await core.createProject(WORDS, null)).created;
  await core.createBoard("Harbor", project);
  return { folder: shown.vault?.path ?? "", id: shown.vault?.id ?? "" };
}

/**
 * Makes an encrypted vault holding `WORDS` in a composed core and closes it; answers its folder,
 * id and key.
 */
async function encryptedVault(root: string, state: MemoryAppState, store = standInStore()) {
  const core = await startCore(root, state, store.port);
  const shown = await core.createVault("Secret", join(root, "Documents"), "main", true);
  const project = (await core.createProject(WORDS, null)).created;
  await core.createBoard("Harbor", project);
  await core.close();
  const id = shown.vault?.id ?? "";
  return {
    folder: shown.vault?.path ?? "",
    id,
    key: store.kept.get(`Notorious/vault/${id}`) ?? "",
  };
}

/**
 * The names of the open vault's projects and boards.
 */
async function namesOf(core: AppCore): Promise<string[]> {
  return (await core.snapshot()).entries.map((entry) => entry.name).sort();
}

Deno.test("composed: with the plugin on (its default), Encrypt runs the plugin's command and the core seals every file", async () => {
  await withRoot(async (root, logged) => {
    const store = standInStore();
    const core = await startCore(root, new MemoryAppState(), store.port);
    try {
      const { folder, id } = await plainVault(core, root);
      // On by default in the public alpha (ADR-0424), so Encrypt is there to run at once.
      assertEquals((await core.snapshot()).plugins?.enabled["encryption"], true);
      await core.runCommand("app.vault.encrypt", {});
      await untilEncrypted(core);
      const key = store.kept.get(`Notorious/vault/${id}`) ?? "";
      assertEquals(key.length, 43);
      assertFalse(JSON.stringify(await core.snapshot()).includes(key), "the page is told no key");
      await core.close();
      await assertNoPlaintext(root, folder);
      assertFalse(logged.some((line) => line.includes(key)));
    } finally {
      await core.close().catch(() => {});
    }
  });
});

Deno.test("hostile: turning the plugin off while an encrypted vault is open is refused, and writes stay sealed", async () => {
  await withRoot(async (root) => {
    const state = new MemoryAppState();
    const store = standInStore();
    const { folder } = await encryptedVault(root, state, store);
    const core = await startCore(root, state, store.port);
    try {
      await core.openVault(folder);
      assertEquals((await core.snapshot()).plugins?.required, ["encryption"]);
      for (const value of ["off", "default", "off"]) {
        await assertRejects(() => core.runCommand("app.plugin.set", { name: "encryption", value }));
        assertEquals((await core.snapshot()).plugins?.enabled["encryption"], true, value);
      }
      await core.createProject(`${WORDS} again`, null);
      assert((await namesOf(core)).includes(WORDS));
      await core.close();
      await assertNoPlaintext(root, folder);
    } finally {
      await core.close().catch(() => {});
    }
  });
});

Deno.test("hostile: the developer's -encryption cannot turn it off while an encrypted vault is open", async () => {
  await withRoot(async (root) => {
    const state = new MemoryAppState();
    const store = standInStore();
    const { folder } = await encryptedVault(root, state, store);
    const build = { packages: CORE_PLUGIN_PACKAGES, environment: "-encryption" };
    const core = await startCore(root, state, store.port, build);
    try {
      assertEquals((await core.snapshot()).plugins?.enabled["encryption"], false, "off, no vault");
      await core.openVault(folder);
      const plugins = (await core.snapshot()).plugins;
      assertEquals(plugins?.enabled["encryption"], true, "on with the encrypted vault open");
      assertEquals(plugins?.required, ["encryption"]);
      await assertRejects(() =>
        core.runCommand("app.plugin.set", { name: "encryption", value: "off" })
      );
      await core.createProject(`${WORDS} again`, null);
      await core.close();
      await assertNoPlaintext(root, folder);
    } finally {
      await core.close().catch(() => {});
    }
  });
});

/**
 * What the gateway answers an agent that calls `name` to turn the encryption plugin off.
 */
async function agentCalls(
  gateway: McpGateway,
  session: AgentSession,
  id: number,
  name: string,
): Promise<string> {
  const answer = await gateway.handle(session, {
    kind: "request",
    request: {
      id,
      method: "tools/call",
      params: { name, arguments: { name: "encryption", value: "off" } },
    },
  });
  return JSON.stringify(answer);
}

Deno.test("hostile: an agent through the MCP gateway cannot turn encryption off or encrypt", async () => {
  await withRoot(async (root) => {
    const state = new MemoryAppState();
    const store = standInStore();
    const { folder } = await encryptedVault(root, state, store);
    const core = await startCore(root, state, store.port);
    const ran: string[] = [];
    const gateway = new McpGateway({
      registry: createRegistry(CORE_PLUGIN_PACKAGES),
      boards: { list: () => [] },
      connect: () => inProcessPair()[1],
      // Whatever reaches the runner reaches the real core.
      vault: (command, input) => {
        ran.push(command);
        return core.runCommand(command, input);
      },
    });
    try {
      await core.openVault(folder);
      const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
      const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
      assert(session instanceof AgentSession);
      gateway.attach(session, () => {});
      const names = ["app.plugin.set", "app_plugin_set", "app.vault.encrypt", "app_vault_encrypt"];
      for (const [index, name] of names.entries()) {
        const response = await agentCalls(gateway, session, 10 + index, name);
        assert(response.includes("isError") || response.includes("error"), response);
      }
      assertEquals(ran, []);
      assertEquals((await core.snapshot()).plugins?.enabled["encryption"], true);
    } finally {
      await gateway.closeAll();
      await core.close();
    }
  });
});

Deno.test("no plugin package: an encrypted vault opens and works sealed, and only Encrypt is refused", async () => {
  await withRoot(async (root, logged) => {
    const state = new MemoryAppState();
    const store = standInStore();
    const { folder, id, key } = await encryptedVault(root, state, store);
    const build = { packages: WITHOUT_ENCRYPTION };
    const core = await startCore(root, state, store.port, build);
    try {
      assertEquals((await core.openVault(folder)).vault?.id, id);
      assert((await namesOf(core)).includes(WORDS), "the vault reads");
      assertEquals((await core.snapshot()).encryption?.state, "encrypted");
      assertEquals((await core.snapshot()).plugins?.enabled["encryption"], true);
      await core.createProject(`${WORDS} again`, null);
      // The key is the core's to show; Encrypt is the plugin's and is not there.
      assertEquals(await core.runCommand("app.vault.key.show", {}), { key });
      await assertRejects(() => core.runCommand("app.vault.encrypt", {}));
      assertFalse(JSON.stringify(await core.snapshot()).includes(key));
      await core.close();
      await assertNoPlaintext(root, folder);
      assertFalse(logged.some((line) => line.includes(key)));
    } finally {
      await core.close().catch(() => {});
    }
  });
});

Deno.test("no plugin package: a locked vault is refused honestly, never opened plain, and unlocks with its key", async () => {
  await withRoot(async (root) => {
    const state = new MemoryAppState();
    const store = standInStore();
    const { folder, id, key } = await encryptedVault(root, state, store);
    store.kept.delete(`Notorious/vault/${id}`);
    const core = await startCore(root, state, store.port, { packages: WITHOUT_ENCRYPTION });
    try {
      const refused = await assertRejects(() => core.openVault(folder), Error);
      assert(refused.message.startsWith("Your files are safe and unchanged."), refused.message);
      assertEquals((await core.snapshot()).vault, null, "never opened as empty or plain");
      assertEquals((await core.snapshot()).recent[0]?.status, "locked");
      await core.runCommand("app.vault.unlock", { vault: id, key });
      assert((await namesOf(core)).includes(WORDS));
      await core.close();
      await assertNoPlaintext(root, folder);
    } finally {
      await core.close().catch(() => {});
    }
  });
});

Deno.test("crash mid-encryption: the conversion is carried on and finished with the plugin off or left out", async () => {
  const builds: Build[] = [
    { packages: WITHOUT_ENCRYPTION },
    { packages: CORE_PLUGIN_PACKAGES, environment: "-encryption" },
    { packages: CORE_PLUGIN_PACKAGES },
  ];
  for (const build of builds) {
    await withRoot(async (root) => {
      const state = new MemoryAppState();
      const store = standInStore();
      const first = await startCore(root, state, store.port);
      const { folder, id } = await plainVault(first, root);
      const names = await namesOf(first);
      await first.close();
      // Cut off midway: the key kept, a step of files sealed, the staged manifest left.
      const keyText = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      store.kept.set(`Notorious/vault/${id}`, keyText);
      const service = await VaultService.start(folder, REPLICA, false);
      await service.beginEncryption(decodeBase64Url(keyText));
      await service.stepEncryption(1);
      await service.close();
      assert((await plainFiles(folder)).length > 0, "some files are still plain");
      const again = await startCore(root, state, store.port, build);
      try {
        await again.openVault(folder);
        assertEquals((await again.snapshot()).plugins?.enabled["encryption"], true);
        await untilEncrypted(again);
        assertEquals(await namesOf(again), names);
        await again.close();
        await assertNoPlaintext(root, folder);
      } finally {
        await again.close().catch(() => {});
      }
    });
  }
});

Deno.test("hostile: no key reaches the log, the snapshot or an error's message or context, even from a careless store", async () => {
  await withRoot(async (root, logged) => {
    // A store that repeats the secret in its refusal: nothing is made, and the key goes nowhere.
    const careless = standInStore(true);
    const core = await startCore(root, new MemoryAppState(), careless.port);
    const refusals: unknown[] = [];
    try {
      refusals.push(
        await assertRejects(() =>
          core.runCommand("app.vault.create", {
            name: "Secret",
            location: join(root, "Documents"),
            encrypted: true,
          })
        ),
      );
      await plainVault(core, root);
      await core.runCommand("app.plugin.set", { name: "encryption", value: "on" });
      refusals.push(await assertRejects(() => core.runCommand("app.vault.encrypt", {})));
      const wrongKey = encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      refusals.push(
        await assertRejects(() =>
          core.runCommand("app.vault.unlock", {
            vault: "01JB8Q00000000000000000ZZZ",
            key: wrongKey,
          })
        ),
      );
      const secrets = [...careless.handed, wrongKey];
      assert(careless.handed.length >= 2, "the store was handed keys");
      const page = JSON.stringify(await core.snapshot());
      for (const refusal of refusals) {
        assert(isNotoriousError(refusal), String(refusal));
        // What leaves the core: the message the page is answered with (`refusalOf`), and the
        // context of the error and of every link of its cause chain. The store's own failure is
        // kept as the cause inside the core for its log, and a refusal is never logged.
        const { causes, ...wire } = toWire(refusal);
        const contexts = JSON.stringify([wire, ...(causes ?? []).map((cause) => cause.context)]);
        for (const secret of secrets) {
          assertFalse(contexts.includes(secret), "an error repeats a key");
        }
      }
      for (const secret of secrets) {
        assertFalse(page.includes(secret), "the snapshot holds a key");
        assertFalse(logged.some((line) => line.includes(secret)), "the log holds a key");
      }
    } finally {
      await core.close();
    }
  });
});

/**
 * @module
 * The core keeps an encrypted vault's search index sealed (#1485, ADR-0154 addendum): the key comes
 * from the key store, the files in the search folder hold none of the vault's words, a reopened
 * core answers from them, a key store that fails when search asks for the key turns the saved index
 * off (search answers from memory and the answer says so) without ever writing a plain file, and a
 * plain vault is unchanged.
 */
import { vaultForCore } from "#vault-devices";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join } from "@std/path";
import { encodeBase64Url } from "@std/encoding";
import { eventually, removeWithRetry } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { ownField } from "@notorious/validation";
import { IOError } from "@notorious/validation/errors";
import { SEARCH_RESULTS, type SearchResults } from "@notorious/protocol";
import { AppCore } from "../src/appCore.ts";
import { PageBridge } from "../src/pageBridge.ts";
import type { SecretPort } from "../src/secretPort.ts";
import { ENCRYPTION_STAND_INS } from "./encryptionStandIns.ts";

const RARE = "zyzzyva";

/**
 * A key store over `kept` that answers the first `goodReads` reads and then fails every request,
 * as Credential Manager stopping part way through a session does.
 */
function flakyStore(kept: Map<string, string>, goodReads: number): SecretPort & { reads: number } {
  const store = {
    reads: 0,
    available: true,
    put: (target: string, secret: string) => Promise.resolve(void kept.set(target, secret)),
    get: (target: string) => {
      store.reads++;
      if (store.reads > goodReads) {
        return Promise.reject(
          new IOError({ message: "the store stopped answering", part: "shell" }),
        );
      }
      return Promise.resolve(kept.get(target) ?? null);
    },
    remove: (target: string) => Promise.resolve(void kept.delete(target)),
  };
  return store;
}

/**
 * A fresh place for a core and a vault, removed after `run`.
 */
async function inRoot(run: (root: string) => Promise<void>): Promise<void> {
  const root = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "notorious-encrypted-search-" }),
  );
  try {
    await run(root);
  } finally {
    await removeWithRetry(root);
  }
}

/**
 * Each test root's app state, shared by every core started over it.
 */
const STATES = new Map<string, MemoryAppState>();

/**
 * The app state of the cores over `root`.
 */
function stateOf(root: string): MemoryAppState {
  const kept = STATES.get(root) ?? new MemoryAppState();
  STATES.set(root, kept);
  return kept;
}

/**
 * A core that keeps its search index in `root/search`, with `secrets` as its key store.
 */
function startCore(root: string, secrets: SecretPort): Promise<AppCore> {
  return AppCore.start({
    appState: stateOf(root),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    journalFolder: join(root, "journal"),
    searchFolder: join(root, "search"),
    secrets,
    pluginCommands: [ENCRYPTION_STAND_INS],
  }, () => newId());
}

/**
 * Makes a vault in `root`, encrypted under a new key when `encrypted`, and answers its folder,
 * id and key.
 */
async function makeVault(root: string, encrypted: boolean) {
  const key = crypto.getRandomValues(new Uint8Array(32));
  const folder = join(root, "Documents", "Vault");
  await Deno.mkdir(join(root, "Documents"), { recursive: true });
  // Made as the device the core over this root is, so the core opens it as its own.
  const { manifest } = await vaultForCore(stateOf(root), folder, encrypted ? key : null);
  return { folder, id: manifest.id, key };
}

/**
 * Adds a board with a note holding `RARE` to the open vault and answers its id.
 */
async function addBoard(core: AppCore): Promise<string> {
  const project = ownField(await core.runCommand("vault.project.create", { name: "P" }), "created");
  const board = ownField(
    await core.runCommand("vault.board.create", { name: "Secret plans", parent: project }),
    "board",
  );
  assert(typeof board === "string");
  const result = await core.run(board, [{
    command: "board.block.add",
    input: {
      block: { id: "note-1", kind: "note", x: 0, y: 0, w: 300, h: 200, text: `${RARE} budget` },
    },
  }], null);
  assert(result.ok);
  return board;
}

/**
 * What `search.query` answers for `query` once the index has read everything waiting.
 */
async function ask(core: AppCore, bridge: PageBridge, query: string): Promise<SearchResults> {
  await core.searchIdle();
  const reply = await bridge.call("search.query", { query, limit: 20 });
  assert(reply.ok);
  return SEARCH_RESULTS.read(reply.value, "search");
}

/**
 * Every file under `folder` with its bytes, by relative name.
 */
async function filesIn(folder: string): Promise<Map<string, Uint8Array>> {
  const found = new Map<string, Uint8Array>();
  async function walk(at: string, prefix: string): Promise<void> {
    for await (const entry of Deno.readDir(at)) {
      if (entry.isDirectory) await walk(join(at, entry.name), `${prefix}${entry.name}/`);
      else found.set(`${prefix}${entry.name}`, await Deno.readFile(join(at, entry.name)));
    }
  }
  try {
    await walk(folder, "");
  } catch (error) {
    if (!(error instanceof Deno.errors.NotFound)) throw error;
  }
  return found;
}

/**
 * True when `bytes` hold `text` as raw bytes.
 */
function holds(bytes: Uint8Array, text: string): boolean {
  const needle = new TextEncoder().encode(text);
  for (let at = 0; at + needle.length <= bytes.length; at++) {
    if (needle.every((byte, index) => bytes[at + index] === byte)) return true;
  }
  return false;
}

Deno.test("encrypted search: the index files of an encrypted vault hold no word and a reopened core answers from them", async () => {
  await inRoot(async (root) => {
    const { folder, id, key } = await makeVault(root, true);
    const kept = new Map([[`Notorious/vault/${id}`, encodeBase64Url(key)]]);
    const first = await startCore(root, flakyStore(kept, 100));
    const bridge = new PageBridge(first);
    try {
      await first.openVault(folder);
      await addBoard(first);
      const answer = await ask(first, bridge, RARE);
      assertEquals([answer.total, answer.savedIndexOff], [1, false]);
    } finally {
      bridge.close();
      await first.close();
    }
    const files = await filesIn(join(root, "search"));
    assertEquals(files.size, 1);
    for (const [name, bytes] of files) {
      assertFalse(holds(bytes, RARE), name);
      assertFalse(holds(bytes, "budget"), name);
      assertFalse(holds(bytes, "NTSG"), name);
    }
    // The same key on the next start: the saved index answers, with nothing off.
    const second = await startCore(root, flakyStore(kept, 100));
    const next = new PageBridge(second);
    try {
      await second.openVault(folder);
      const reopened = await eventually(async () => {
        const reply = await next.call("search.query", { query: RARE, limit: 20 });
        const results = reply.ok ? SEARCH_RESULTS.read(reply.value, "search") : null;
        return results !== null && results.total === 1 ? results : null;
      }, "the reopened vault answers");
      assertEquals(reopened.savedIndexOff, false);
    } finally {
      next.close();
      await second.close();
    }
    // Opening it again with the wrong key is refused by the vault itself, before search is asked.
    assertEquals((await filesIn(join(root, "search"))).size, 1);
  });
});

Deno.test("fault injection: a key store that fails when search asks for the key turns the saved index off", async () => {
  await inRoot(async (root) => {
    const { folder, id, key } = await makeVault(root, true);
    const kept = new Map([[`Notorious/vault/${id}`, encodeBase64Url(key)]]);
    // The vault opens (one read), then the store stops answering before search asks.
    const core = await startCore(root, flakyStore(kept, 1));
    const bridge = new PageBridge(core);
    try {
      await core.openVault(folder);
      await addBoard(core);
      // Search still answers, from memory, and the answer says the saved index is off.
      const answer = await ask(core, bridge, RARE);
      assertEquals([answer.total, answer.savedIndexOff], [1, true]);
    } finally {
      bridge.close();
      await core.close();
    }
    // Nothing was written for the vault: no plain index file, no sealed one.
    assertEquals((await filesIn(join(root, "search"))).size, 0);
  });
});

Deno.test("encrypted search: a plain vault keeps plain index files and never asks the key store for a vault key", async () => {
  await inRoot(async (root) => {
    // A key store that records every request, so asking it at all shows.
    const { folder } = await makeVault(root, false);
    const asked: string[] = [];
    const store: SecretPort = {
      available: true,
      put: (target) => Promise.resolve(void asked.push(`put ${target}`)),
      get: (target) => {
        asked.push(`get ${target}`);
        return Promise.resolve(null);
      },
      remove: (target) => Promise.resolve(void asked.push(`remove ${target}`)),
    };
    const core = await startCore(root, store);
    const bridge = new PageBridge(core);
    try {
      await core.openVault(folder);
      await addBoard(core);
      const answer = await ask(core, bridge, RARE);
      assertEquals([answer.total, answer.savedIndexOff], [1, false]);
    } finally {
      bridge.close();
      await core.close();
    }
    // The device's own signing key is asked for (ADR-0404 §4); no vault key ever is.
    assertEquals(asked.filter((each) => !each.includes("Notorious/device/")), []);
    const files = await filesIn(join(root, "search"));
    assertEquals(files.size, 1);
    assert([...files.values()].every((bytes) => holds(bytes, RARE)));
  });
});

Deno.test("encrypted search: a vault converted while the app runs loses its plain index files", async () => {
  await inRoot(async (root) => {
    const { folder, id, key } = await makeVault(root, false);
    const kept = new Map<string, string>();
    const core = await startCore(root, flakyStore(kept, 100));
    const bridge = new PageBridge(core);
    try {
      await core.openVault(folder);
      await addBoard(core);
      assertEquals((await ask(core, bridge, RARE)).total, 1);
      // Stand in for a conversion: the key is kept and the manifest names it.
      kept.set(`Notorious/vault/${id}`, encodeBase64Url(key));
      const manifestPath = join(folder, "notorious.json");
      const manifest: Record<string, unknown> = JSON.parse(await Deno.readTextFile(manifestPath));
      // The core only asks whether the manifest names an encryption; the worker checks its shape.
      manifest["format"] = 3;
      manifest["encryption"] = { scheme: "aes-256-gcm-hkdf-sha256", keyCheck: "0".repeat(16) };
      await Deno.writeTextFile(manifestPath, JSON.stringify(manifest));
      core.searchSealingChanged(id);
      await eventually(async () => {
        const files = await filesIn(join(root, "search"));
        return [...files.values()].every((bytes) => !holds(bytes, RARE)) ? true : null;
      }, "no plain index file is left");
      assertEquals((await ask(core, bridge, RARE)).total, 1);
    } finally {
      bridge.close();
      await core.close();
    }
    const files = await filesIn(join(root, "search"));
    assertEquals(files.size, 1);
    for (const bytes of files.values()) assertFalse(holds(bytes, RARE));
  });
});

Deno.test("encrypted search: encrypting a vault in place seals its saved index files when the last file is sealed", async () => {
  await inRoot(async (root) => {
    const { folder } = await makeVault(root, false);
    const kept = new Map<string, string>();
    const core = await startCore(root, flakyStore(kept, 1_000));
    const bridge = new PageBridge(core);
    try {
      await core.openVault(folder);
      await addBoard(core);
      assertEquals((await ask(core, bridge, RARE)).total, 1);
      // The index is saved plain, as the vault is.
      await eventually(async () => {
        const files = await filesIn(join(root, "search"));
        return [...files.values()].some((bytes) => holds(bytes, RARE)) ? true : null;
      }, "a plain index file is saved");
      await core.runCommand("app.vault.encrypt", {});
      await eventually(async () => {
        const state = (await core.snapshot()).encryption;
        return state?.state === "encrypted" ? true : null;
      }, "the vault is encrypted");
      // Nobody called searchSealingChanged here: finishing the conversion does.
      await eventually(async () => {
        const files = await filesIn(join(root, "search"));
        return [...files.values()].every((bytes) => !holds(bytes, RARE)) ? true : null;
      }, "no plain index file is left");
      assertEquals((await ask(core, bridge, RARE)).total, 1);
    } finally {
      bridge.close();
      await core.close();
    }
    const files = await filesIn(join(root, "search"));
    assertEquals(files.size, 1);
    for (const bytes of files.values()) assertFalse(holds(bytes, RARE));
  });
});

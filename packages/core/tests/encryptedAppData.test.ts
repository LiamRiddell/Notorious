/**
 * @module
 * What the app data folder still shows of an encrypted vault, through a real core with its folders
 * on the disk (#4108, #4248). The website, the encrypted vaults page and the security page say that
 * only the search index is encrypted there so far, and that other things, the names of deleted
 * boards among them, are not. This holds that sentence to what is on the disk. When #4248 seals the
 * rest, the second half fails here, and the pages are changed with it. The pictures of boards and
 * what an agent's read keeps of their words need a window or an agent, and #4248 says where they are.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { join, relative } from "@std/path";
import { removeWithRetry } from "#test-kit";
import { type AppState, KvAppState, newId } from "@notorious/vault";
import { ownField } from "@notorious/validation";
import { AppCore } from "../src/appCore.ts";
import { standInSecrets } from "./fixtures/standInSecrets.ts";
import { ENCRYPTION_STAND_INS } from "./encryptionStandIns.ts";

/**
 * The words the test puts in the vault, each found nowhere else.
 */
const WORDS = Object.freeze({
  block: "zyzzyvablock",
  draft: "zyzzyvadraft",
  deleted: "zyzzyvadeleted",
});

/**
 * The first bytes of a file the vault's key seals.
 */
const SEALED = "NTSE";

/**
 * Every file under `folder` as Latin text, by its path from there.
 */
async function textsUnder(folder: string, root = folder): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  for await (const entry of Deno.readDir(folder)) {
    const path = join(folder, entry.name);
    if (entry.isDirectory) {
      for (const [name, text] of await textsUnder(path, root)) found.set(name, text);
    } else {
      const text = new TextDecoder("latin1").decode(await Deno.readFile(path));
      found.set(relative(root, path).replaceAll("\\", "/"), text);
    }
  }
  return found;
}

/**
 * Starts a core that keeps what it keeps of a vault in `app`, with its vaults in `vaults`.
 */
function startCore(appState: AppState, app: string, vaults: string): Promise<AppCore> {
  return AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: vaults,
    journalFolder: join(app, "journal"),
    searchFolder: join(app, "search"),
    secrets: standInSecrets().port,
    pluginCommands: [ENCRYPTION_STAND_INS],
  }, () => newId());
}

/**
 * Makes an encrypted vault with a note's words on a board, a comment begun and not sent, and a
 * board that is deleted again.
 */
async function useEncryptedVault(core: AppCore, vaults: string): Promise<void> {
  await core.runCommand("app.vault.create", { name: "Safe", location: vaults, encrypted: true });
  const project = ownField(await core.runCommand("vault.project.create", { name: "P" }), "created");
  const make = async (name: string) =>
    await core.runCommand("vault.board.create", { name, parent: project });
  const board = String(ownField(await make("Kept"), "board"));
  const block = { id: "n1", kind: "note", x: 0, y: 0, w: 300, h: 200, text: WORDS.block };
  assert((await core.run(board, [{ command: "board.block.add", input: { block } }], null)).ok);

  const anchor = { type: "board", x: 1, y: 2 };
  const drafts = { threads: [{ id: "t1", anchor, text: WORDS.draft }], replies: {} };
  const kept = { key: "comments.drafts", board, value: JSON.stringify(drafts) };
  await core.runCommand("app.device.keep", kept);

  const deleted = ownField(await make(WORDS.deleted), "created");
  await core.runCommand("vault.entry.remove", { entry: deleted });
  await core.searchIdle();
}

Deno.test("an encrypted vault: in the app data folder the search index is sealed, and other things are not yet (#4248)", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-app-data-" }));
  try {
    const [app, vaults] = [join(root, "app"), join(root, "vaults")];
    await Deno.mkdir(app);
    const appState = await KvAppState.open(app);
    const core = await startCore(appState, app, vaults);
    try {
      await useEncryptedVault(core, vaults);
    } finally {
      await core.close();
      appState.close();
    }
    const files = [...await textsUnder(app)];

    // Every saved search file is sealed, so none shows a word.
    const search = files.filter(([name]) => name.startsWith("search/"));
    assert(search.length > 0, "the search index was saved");
    for (const [name, text] of search) {
      assertEquals(text.slice(0, SEALED.length), SEALED, name);
      assertFalse(text.includes(WORDS.block), name);
    }

    // What is not encrypted yet, found where the security page says it is.
    const state = files.flatMap(([name, text]) => name.startsWith("state.kv") ? [text] : []);
    assert(state.some((text) => text.includes(WORDS.draft)), "a comment begun and not sent");
    assert(state.some((text) => text.includes(WORDS.deleted)), "the name of a deleted board");
  } finally {
    await removeWithRetry(root);
  }
});

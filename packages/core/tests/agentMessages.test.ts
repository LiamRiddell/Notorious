/**
 * @module
 * An agent is told a failure without the person's folders (#800): `withoutFolders` replaces each
 * folder the core knows with a plain name for it, the longest first and in either separator, and
 * answers a plain sentence when an absolute path is still left; the core's `agentMessage` knows
 * the vaults' folders, the default vault location and the app data folders, and the agent's
 * vault commands and thread tools go through it. Boundary: a bare root, the length limit, a
 * vault inside the default location. Hostile: a `$` pattern in a vault's name, prototype words,
 * a vault removed while an agent works in it.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import {
  HIDDEN_FAILURE,
  type KnownFolder,
  MAX_AGENT_MESSAGE,
  withoutFolders,
} from "../src/agentMessages.ts";
import { AppCore } from "../src/appCore.ts";
import { agentThreads } from "../src/coreService.ts";
import { removeWithRetry } from "./removeFolder.ts";

const TRIP: KnownFolder = {
  path: "C:\\Users\\sam\\Documents\\Trip",
  label: "the folder of Trip",
};
const DOCUMENTS: KnownFolder = {
  path: "C:\\Users\\sam\\Documents",
  label: "the default vault location",
};

Deno.test("without folders: a known folder is named, in either separator", () => {
  assertEquals(
    withoutFolders(`Trip is no longer at ${TRIP.path}`, [TRIP]),
    "Trip is no longer at the folder of Trip",
  );
  assertEquals(
    withoutFolders("open 'C:/Users/sam/Documents/Trip/boards/x.json'", [TRIP]),
    "open 'the folder of Trip/boards/x.json'",
  );
  assertEquals(
    withoutFolders("a message must say something", [TRIP]),
    "a message must say something",
  );
});

Deno.test("without folders: boundary: the longest first, a bare root, the length limit", () => {
  const inside = withoutFolders(`${TRIP.path} and ${DOCUMENTS.path}\\Other`, [DOCUMENTS, TRIP]);
  assertEquals(inside, "the folder of Trip and the default vault location\\Other");
  // A bare root would match inside any word, so it is left, and the path it starts is hidden.
  assertEquals(
    withoutFolders("open '/home/sam/x'", [{ path: "/", label: "root" }]),
    HIDDEN_FAILURE,
  );
  assertEquals(withoutFolders("x".repeat(10_000), []).length, MAX_AGENT_MESSAGE);
  assertEquals(withoutFolders("", [TRIP]), "");
});

Deno.test("without folders: an absolute path no folder covers hides the whole message", () => {
  for (
    const message of [
      "the vault at D:\\Vaults\\Trip has moved",
      "No such file or directory (os error 2): open '/Users/sam/Notorious/x'",
      "denied: \\\\server\\share\\Trip",
      "at /home/sam/.local/share/notorious/journal",
    ]
  ) {
    assertEquals(withoutFolders(message, [TRIP]), HIDDEN_FAILURE, message);
  }
  // Slashes that are not a path stay: a ratio, a date, a board link.
  for (const message of ["3/4 done", "on 10/11", "notorious://boards/01JB/blocks/a"]) {
    assertEquals(withoutFolders(message, []), message);
  }
});

Deno.test("without folders: hostile: replacement patterns and prototype words are text", async () => {
  const dollar: KnownFolder = { path: "C:\\Vaults\\Cash", label: "the folder of Cash $' $& $1" };
  assertEquals(
    withoutFolders("at C:\\Vaults\\Cash now", [dollar]),
    "at the folder of Cash $' $& $1 now",
  );
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const folder = { path: `C:\\Vaults\\${word}`, label: `the folder of ${word}` };
      assertEquals(withoutFolders(`at ${folder.path}`, [folder]), `at the folder of ${word}`);
    }
  });
});

Deno.test("agent threads: a failing thread tool tells the agent no folder", async () => {
  const failing = () => Promise.reject(new Error(`the vault at ${TRIP.path} has moved`));
  const runner = agentThreads({
    threadPost: failing,
    threadRead: failing,
    agentActivity: failing,
    agentMessage: (error) =>
      Promise.resolve(withoutFolders(error instanceof Error ? error.message : "", [TRIP])),
  });
  for (
    const asked of [
      () => runner.post("t", "hi", "message", "Scout", null),
      () => runner.read("t", null, 10, null),
      () => runner.activity({ board: null, thread: null, before: null, limit: 10 }, null),
    ]
  ) {
    const failure = await assertRejects(asked, Error);
    assertEquals(failure.message, "the vault at the folder of Trip has moved");
  }
});

Deno.test("agent message: realistic: a vault removed while an agent posts names no folder", async () => {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-agent-message-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  try {
    await core.createVault("Trip", join(root, "Documents"));
    const vault = (await core.snapshot()).vault;
    assert(vault !== null && vault !== undefined);
    // Its own folder is named as the vault, the default location as itself.
    assertEquals(
      await core.agentMessage(new Error(`the vault at ${vault.path} has moved`)),
      "the vault at the folder of Trip has moved",
    );
    assertEquals(
      await core.agentMessage(new Error(`cannot write ${join(root, "Documents", "x")}`)),
      `cannot write ${join("the default vault location", "x")}`,
    );
    // The folder goes while the vault is open: the agent's post fails without naming it.
    await removeWithRetry(vault.path);
    const runner = agentThreads(core);
    const failure = await assertRejects(
      () => runner.post(newId(), "hello", "message", "Scout", null),
      Error,
    );
    assert(!failure.message.includes(root), failure.message);
    await assertRejects(
      () => core.runAgentCommand("not.a.command", {}, null),
      Error,
      "not a vault command",
    );
  } finally {
    await core.close().catch(() => {});
    await removeWithRetry(root);
  }
});

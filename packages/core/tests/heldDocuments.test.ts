/**
 * @module
 * The documents whose edits wait for a plugin update, as the core keeps them for the page (#3564):
 * the vault worker's list is kept on the attached vault and the page told only when it changed, a
 * worker restarted under the question (the fault injected here) is logged and leaves the list as it
 * was, the answer is read through a schema that refuses a flood, look-alikes and anything that is
 * not a document id, and the snapshot's plugins carry the list only when there is one.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { check } from "@notorious/validation";
import { PLUGINS_VIEW } from "@notorious/protocol";
import { HELD_DOCUMENTS } from "../src/vaultFloors.ts";
import { type HeldHolder, readHeld, sameHeld } from "../src/heldDocuments.ts";
import { VaultAnswerError } from "../src/vaultAnswerError.ts";
import type { VaultThread } from "../src/vaultThread.ts";
import { VaultRestarted } from "../src/vaultRefusals.ts";
import { AttachedVault, type AttachedVaultEvent, HEALTHY } from "../src/attachedVault.ts";

const FIRST = "01JB8Q00000000000000000BRD";
const SECOND = "01JB8Q00000000000000000BR2";

/**
 * A thread that answers `held` in turn: a list, or a failure.
 */
function threadAnswering(
  ...held: (readonly string[] | Error)[]
): Pick<VaultThread, "heldDocuments"> {
  let turn = 0;
  return {
    heldDocuments: () => {
      const answer = held[Math.min(turn++, held.length - 1)];
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer ?? []);
    },
  };
}

Deno.test("held documents are kept on the vault, and the page is told once per change", async () => {
  const vault: HeldHolder = { heldDocuments: [] };
  let told = 0;
  const thread = threadAnswering([FIRST], [FIRST], [FIRST, SECOND], []);
  for (let ask = 0; ask < 4; ask++) await readHeld(vault, thread, () => told += 1);
  assertEquals(vault.heldDocuments, []);
  assertEquals(
    told,
    3,
    "told on the first list, the second list and the empty one, not the repeat",
  );
});

Deno.test("a worker restarted under the question is logged and leaves the list as it was (fault injection)", async () => {
  const vault: HeldHolder = { heldDocuments: [FIRST] };
  let told = 0;
  await readHeld(vault, threadAnswering(new VaultRestarted()), () => told += 1);
  assertEquals(vault.heldDocuments, [FIRST]);
  assertEquals(told, 0);
  await readHeld(
    vault,
    threadAnswering(new VaultAnswerError("the vault answered with a malformed list")),
    () => told += 1,
  );
  assertEquals(vault.heldDocuments, [FIRST]);
  await readHeld(vault, threadAnswering([SECOND]), () => told += 1);
  assertEquals(vault.heldDocuments, [SECOND], "the next read asks again and takes the answer");
  assertEquals(told, 1);
});

Deno.test("hostile: the answer is a list of at most 1,000 document ids and nothing else", () => {
  assert(check(HELD_DOCUMENTS, []).ok);
  assert(check(HELD_DOCUMENTS, [FIRST]).ok);
  const flood = Array.from({ length: 1_001 }, () => FIRST);
  assertFalse(check(HELD_DOCUMENTS, flood).ok);
  for (
    const bad of [
      "",
      FIRST.toLowerCase(),
      `${FIRST}x`,
      "../tree",
      "<script>",
      "ＡＢＣ",
      "docs/" + FIRST,
    ]
  ) {
    assertFalse(check(HELD_DOCUMENTS, [bad]).ok, bad);
  }
  for (const value of [FIRST, 7, null, { 0: FIRST }, [1], [null]]) {
    assertFalse(check(HELD_DOCUMENTS, value).ok);
  }
});

Deno.test("same held lists compare by order and content", () => {
  assert(sameHeld([], []));
  assert(sameHeld([FIRST, SECOND], [FIRST, SECOND]));
  assertFalse(sameHeld([FIRST], [SECOND]));
  assertFalse(sameHeld([FIRST], [FIRST, SECOND]));
});

Deno.test("the snapshot's plugins carry held only when there are some, and read back through the schema", () => {
  const base = { enabled: { stickies: true }, pinned: [] };
  assert(check(PLUGINS_VIEW, base).ok);
  const read = check(PLUGINS_VIEW, { ...base, held: [FIRST] });
  assert(read.ok);
  assertEquals(read.value.held, [FIRST]);
  assertFalse(
    check(PLUGINS_VIEW, { ...base, held: Array.from({ length: 1_001 }, () => FIRST) }).ok,
  );
  assertFalse(check(PLUGINS_VIEW, { ...base, held: ["x".repeat(65)] }).ok);
  assertFalse(check(PLUGINS_VIEW, { ...base, held: FIRST }).ok);
});

Deno.test("an attached vault names the held documents as its health is watched, and tells the page", async () => {
  const events: AttachedVaultEvent[] = [];
  const thread: VaultThread = Object.assign(Object.create(null), {
    floors: () => Promise.reject(new VaultRestarted()),
    heldDocuments: () => Promise.resolve([FIRST]),
    health: () => Promise.resolve(HEALTHY),
  });
  const vault = new AttachedVault(
    {
      id: "01JB8Q00000000000000000VLT",
      name: "Trip",
      path: ".",
      lastOpened: "2026-10-25T00:00:00.000Z",
    },
    thread,
    (event) => events.push(event),
  );
  try {
    // The poll asks the worker once at once; a few turns let its answers land.
    vault.watchHealth(1_000_000);
    for (let turn = 0; turn < 8; turn++) await Promise.resolve();
    assertEquals(vault.heldDocuments, [FIRST]);
    assert(events.some((event) => event.type === "app.changed"));
  } finally {
    vault.stop(null);
  }
});

Deno.test("a stale worker's answer is ignored once the vault has a fresh worker (restart under the question)", async () => {
  let answerStale: (held: readonly string[]) => void = () => {};
  const stale: VaultThread = Object.assign(Object.create(null), {
    floors: () => Promise.reject(new VaultRestarted()),
    heldDocuments: () => new Promise<readonly string[]>((resolve) => answerStale = resolve),
    health: () => Promise.resolve(HEALTHY),
  });
  const fresh: VaultThread = Object.assign(Object.create(null), {
    floors: () => Promise.reject(new VaultRestarted()),
    heldDocuments: () => Promise.resolve([SECOND]),
    health: () => Promise.resolve(HEALTHY),
  });
  const vault = new AttachedVault(
    {
      id: "01JB8Q00000000000000000VLT",
      name: "Trip",
      path: ".",
      lastOpened: "2026-10-25T00:00:00.000Z",
    },
    stale,
    () => {},
  );
  try {
    // The stale worker is asked, the supervisor replaces it, and the fresh one is read.
    vault.watchHealth(1_000_000);
    vault.thread = fresh;
    await readHeld(vault, fresh, () => {}, () => fresh === vault.thread);
    assertEquals(vault.heldDocuments, [SECOND]);
    // The stale worker answers late: its list is dropped, not kept over the fresh one.
    answerStale([FIRST]);
    for (let turn = 0; turn < 8; turn++) await Promise.resolve();
    assertEquals(vault.heldDocuments, [SECOND]);
  } finally {
    vault.stop(null);
  }
});

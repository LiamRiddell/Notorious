/**
 * @module
 * How the core reads and passes on the boards a vault worker names as newer than this build
 * (#1149, ADR-0304): the lists are read defensively (a hostile worker never crashes the core or
 * shuts a board it did not name), the page is told of the newer boards and never of the boards to
 * open afresh, and the core acts on those each time they are named.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import type { VaultHealth, VaultRecord } from "@notorious/vault";
import { AttachedVault, type AttachedVaultEvent, HEALTHY } from "../src/attachedVault.ts";
import { readHealth } from "../src/vaultHealthRead.ts";
import type { VaultThread } from "../src/vaultThread.ts";

const BOARD = "01JB8Q00000000000000000BRD";
const OTHER = "01JB8Q00000000000000000XYZ";

Deno.test("newer boards: a well-formed list reads as it is, and an empty one reads as none", () => {
  const read = readHealth({ ...HEALTHY, newerBoards: [BOARD, OTHER], reopen: [OTHER] });
  assertEquals(read.newerBoards, [BOARD, OTHER]);
  assertEquals(read.reopen, [OTHER]);
  // A vault with nothing wrong reads exactly as it did before the lists existed.
  assertEquals(readHealth({ ...HEALTHY, newerBoards: [], reopen: [] }), HEALTHY);
});

Deno.test("newer boards: a hostile list names nothing and never crashes", () => {
  const hostile: unknown[] = [
    "not a list",
    7,
    null,
    { 0: BOARD, length: 1 },
    [1, null, {}, [], "", "x".repeat(10_000), "../" + BOARD, BOARD.toLowerCase(), BOARD + "0"],
    PROTOTYPE_WORDS,
  ];
  for (const value of hostile) {
    const read = readHealth({ ...HEALTHY, newerBoards: value, reopen: value });
    assertEquals(read, HEALTHY, JSON.stringify(value)?.slice(0, 60));
  }
  // The good entries of a mixed list are kept, in order, and only those.
  assertEquals(
    readHealth({ ...HEALTHY, newerBoards: ["bad", BOARD, 3, OTHER] }).newerBoards,
    [BOARD, OTHER],
  );
});

Deno.test("newer boards: a huge list is cut, and inherited or getter fields are never read", () => {
  const many = Array.from({ length: 100_000 }, () => BOARD);
  assertEquals(readHealth({ ...HEALTHY, newerBoards: many }).newerBoards?.length, 1_000);
  let ran = false;
  const getter = {
    get newerBoards() {
      ran = true;
      return [BOARD];
    },
  };
  assertEquals(readHealth(getter), HEALTHY);
  assertEquals(ran, false, "the getter never runs");
  assertEquals(readHealth(Object.create({ newerBoards: [BOARD], reopen: [BOARD] })), HEALTHY);
});

/**
 * A vault with nothing wired but the callbacks, and what they were told.
 */
function attached() {
  const events: AttachedVaultEvent[] = [];
  const reopened: (readonly string[])[] = [];
  const record: VaultRecord = {
    id: "01JB8Q00000000000000000VLT",
    name: "Trip",
    path: ".",
    lastOpened: "2026-10-25T00:00:00.000Z",
  };
  const thread: VaultThread = Object.create(null);
  const vault = new AttachedVault(
    record,
    thread,
    (event) => events.push(event),
    (boards) => reopened.push(boards),
  );
  return { vault, events, reopened };
}

Deno.test("newer boards: the page hears of newer boards and never of the ones to open afresh", () => {
  const { vault, events, reopened } = attached();
  const answer: VaultHealth = { ...HEALTHY, newerBoards: [BOARD], reopen: [OTHER] };
  vault.setHealth(answer);
  assertEquals(reopened, [[OTHER]]);
  assertEquals(vault.health, { ...HEALTHY, newerBoards: [BOARD] });
  assertEquals(events.length, 1);
  const first = events[0];
  assertEquals(first?.type === "vault.health" ? first.health.newerBoards : null, [BOARD]);
  assertEquals(
    first?.type === "vault.health" ? Object.hasOwn(first.health, "reopen") : null,
    false,
  );
  // Named again, it is acted on again (the core guards against a second at once); the page is
  // told nothing, since nothing it shows changed.
  vault.setHealth(answer);
  assertEquals(reopened, [[OTHER], [OTHER]]);
  assertEquals(events.length, 1);
  // The board stops being named: the page hears the banner can go.
  vault.setHealth(HEALTHY);
  assertEquals(events.length, 2);
  assertEquals(vault.health, HEALTHY);
  assertEquals(reopened.length, 2, "nothing named, nothing to open afresh");
});

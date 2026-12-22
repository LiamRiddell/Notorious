/**
 * @module
 * The stored lock in the protocol (#132, ADR-0071): the `lock` edit carries a block and true or
 * false and nothing else, so no edit can name who locked; a block read back carries `locked` and
 * `lockedBy`, a person or an agent with a name, or null; and `locked_block` is a refusal of its
 * own, apart from the held lock's `locked`.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  lockedMessage,
  MAX_NAME,
  parseClientMessage,
  readServerMessage,
  REFUSAL_CODES,
} from "../module.ts";

const BOARD = "01JB8Q00000000000000000KCK";

/**
 * Whether a raw command carrying `operation` is read.
 */
function commandReads(operation: unknown): boolean {
  return parseClientMessage({
    type: "command",
    id: 1,
    board: BOARD,
    operations: [operation],
    note: null,
  })
    .ok;
}

/**
 * A block as a read returns it, with `fields` over its defaults.
 */
function blockView(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    id: "b1",
    kind: "sticky",
    x: 0,
    y: 0,
    w: 220,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    style: {},
    z: "V",
    locked: false,
    lockedBy: null,
    ...fields,
  };
}

/**
 * Whether a read answer holding `block` is read.
 */
function viewReads(block: unknown): boolean {
  return readServerMessage({
    type: "blocks",
    id: 1,
    board: BOARD,
    seq: 0,
    blocks: [block],
    connectors: [],
  }).ok;
}

Deno.test("block lock protocol: the lock edit carries a block and true or false, nothing else", () => {
  assert(commandReads({ action: "lock", id: "b1", locked: true }));
  assert(commandReads({ action: "lock", id: "b1", locked: false }));
  const refused: unknown[] = [
    { action: "lock", id: "b1", locked: "true" },
    { action: "lock", id: "b1" },
    { action: "lock", locked: true },
    { action: "lock", id: "b1", locked: true, lockedBy: { kind: "person", name: "Ana" } },
    { action: "lock", id: "../b1", locked: true },
    { action: "lock", id: "x".repeat(65), locked: true },
    { action: "Lock", id: "b1", locked: true },
  ];
  for (const operation of refused) {
    assertEquals(commandReads(operation), false, JSON.stringify(operation));
  }
  for (const word of PROTOTYPE_WORDS) {
    assert(commandReads({ action: "lock", id: word, locked: true }), word);
  }
});

Deno.test("block lock protocol: a block read back says whether it is locked and by whom", () => {
  assert(viewReads(blockView({})));
  assert(
    viewReads(blockView({ locked: true, lockedBy: { kind: "agent", name: "Research agent" } })),
  );
  assert(viewReads(blockView({ locked: true, lockedBy: null })), "locked by nobody known");
  const refused = [
    { locked: "yes" },
    { lockedBy: { kind: "robot", name: "Ana" } },
    { lockedBy: { kind: "person", name: "x".repeat(MAX_NAME + 1) } },
    { lockedBy: { kind: "person", name: "Ana", extra: 1 } },
    { lockedBy: "Ana" },
  ];
  for (const fields of refused) {
    assertEquals(viewReads(blockView(fields)), false, JSON.stringify(fields));
  }
  const { locked: _locked, ...withoutLock } = blockView({});
  assertEquals(viewReads(withoutLock), false, "a block read back always says");
});

Deno.test("block lock protocol: locked_block is its own refusal, and the message names who", () => {
  assert(REFUSAL_CODES.includes("locked_block"));
  assert(REFUSAL_CODES.includes("locked"));
  const read = readServerMessage({
    type: "refused",
    id: 1,
    code: "locked_block",
    message: "Locked by Ana. Unlock block b1 to change it (edit 1)",
    locks: [],
    retryAfter: null,
  });
  assert(read.ok);
  assertEquals(lockedMessage({ kind: "person", name: "Ana" }), "Locked by Ana");
  assertEquals(lockedMessage(null), "Locked");
});

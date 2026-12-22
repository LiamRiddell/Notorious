/**
 * @module
 * The stored lock of a connector in the protocol (#1099, ADR-0300, protocol 51): the `lock` edit
 * names a line with `item: "connector"` and nothing else, so no edit can name who locked; a
 * connector read back carries `locked`, only ever true, and `lockedBy`, a person or an agent with
 * a name; and anything else is refused by schema.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  COLLABORATION_PROTOCOL_VERSION,
  LOCKED_ITEMS,
  MAX_NAME,
  parseClientMessage,
  readServerMessage,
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
  }).ok;
}

/**
 * A connector as a read returns it, with `fields` over its defaults.
 */
function connectorView(fields: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return {
    id: "c1",
    from: "a",
    to: "b",
    label: "",
    z: "V",
    fromAnchor: "auto",
    toAnchor: "auto",
    ...fields,
  };
}

/**
 * Whether a read answer holding `connector` is read.
 */
function viewReads(connector: unknown): boolean {
  return readServerMessage({
    type: "blocks",
    id: 1,
    board: BOARD,
    seq: 0,
    blocks: [],
    connectors: [connector],
  }).ok;
}

Deno.test("connector lock: protocol 51 brought it, and the one item a lock edit can name is a connector", () => {
  assert(COLLABORATION_PROTOCOL_VERSION >= 51);
  assertEquals([...LOCKED_ITEMS], ["connector"]);
});

Deno.test("connector lock: a lock edit names a line, or a block by naming nothing", () => {
  assert(commandReads({ action: "lock", id: "c1", locked: true, item: "connector" }));
  assert(commandReads({ action: "lock", id: "c1", locked: false, item: "connector" }));
  assert(commandReads({ action: "lock", id: "b1", locked: true }));
});

Deno.test("hostile: a lock edit with another item, an owner or a prototype name is refused", () => {
  const refused = [
    { action: "lock", id: "c1", locked: true, item: "block" },
    { action: "lock", id: "c1", locked: true, item: "" },
    { action: "lock", id: "c1", locked: true, item: 1 },
    { action: "lock", id: "c1", locked: true, item: ["connector"] },
    { action: "lock", id: "c1", locked: true, item: "Connector" },
    { action: "lock", id: "c1", locked: true, item: "connector", lockedBy: { kind: "person" } },
    { action: "lock", id: "c1", locked: "true", item: "connector" },
    { action: "lock", id: "../c1", locked: true, item: "connector" },
    { action: "lock", id: "x".repeat(65), locked: true, item: "connector" },
  ];
  for (const operation of refused) assert(!commandReads(operation), JSON.stringify(operation));
  for (const word of PROTOTYPE_WORDS) {
    assert(!commandReads({ action: "lock", id: "c1", locked: true, item: word }), word);
  }
});

Deno.test("connector lock: a connector read carries locked and who locked it", () => {
  assert(viewReads(connectorView({})));
  assert(viewReads(connectorView({ locked: true })));
  assert(
    viewReads(connectorView({ locked: true, lockedBy: { kind: "person", name: "Ana" } })),
  );
  assert(viewReads(connectorView({ locked: true, lockedBy: { kind: "agent", name: "Bot" } })));
});

Deno.test("hostile: a connector read with a lock that is not true, or an owner that is no owner, is refused", () => {
  const refused = [
    { locked: false },
    { locked: "true" },
    { locked: 1 },
    { locked: true, lockedBy: null },
    { locked: true, lockedBy: { kind: "robot", name: "x" } },
    { locked: true, lockedBy: { kind: "person" } },
    { locked: true, lockedBy: { kind: "person", name: "x".repeat(MAX_NAME + 1) } },
    { locked: true, lockedBy: "Ana" },
  ];
  for (const fields of refused) assert(!viewReads(connectorView(fields)), JSON.stringify(fields));
});

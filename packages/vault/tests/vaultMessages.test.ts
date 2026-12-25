/**
 * @module
 *
 * Tests of how the vault worker reads its messages: which messages it takes, how a bad one is
 * refused by the field at fault before the vault is touched, and the order rule of a restore.
 * Every refusal here is answered at once, so no vault is opened.
 */
import { assert, assertEquals } from "@std/assert";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  VALUE_EDGES,
} from "#test-kit";
import { handleVaultMessage, newId, type VaultReply, VaultWorkerState } from "../module.ts";
import { failureCode, MAX_RESTORE_ENTRIES, parentsComeFirst } from "../src/vaultMessages.ts";
import { SchemaError, ThreadIndexError, ThreadMessagesError, TreeError } from "@notorious/model";
import { DocumentError } from "../src/documentManifest.ts";

/**
 * What the worker does with `data` right away: false when the message is not the vault's, the
 * refusal's message when it is refused, or true when it was taken to run.
 */
function offer(data: unknown): boolean | string {
  const replies: VaultReply[] = [];
  const taken = handleVaultMessage(new VaultWorkerState(), data, [], (reply) => {
    replies.push(reply);
  });
  if (!taken) return false;
  const [reply] = replies;
  if (reply === undefined) return true;
  assert(reply.type === "error" && reply.code === "invalid_message", JSON.stringify(reply));
  return reply.message;
}

const board = newId();

/**
 * A restore of one project entry at the top, with `changes` laid over it.
 */
function restoreOf(changes: Record<string, unknown>[]): Record<string, unknown> {
  const entries = changes.map((change, index) => ({
    key: `${index + 1}@1`,
    kind: "project",
    name: "Plan",
    parent: null,
    documentId: null,
    ...change,
  }));
  return { type: "vault.entry.restore", id: 1, entries, parent: null };
}

/**
 * Lets the requests taken to run settle against the missing vault before the test ends.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

Deno.test("vault messages: every well formed message is taken to run", async () => {
  const messages = [
    { type: "vault.project.create", id: 1, name: "Plan", parent: null },
    { type: "vault.board.create", id: 2, name: "Plan", parent: "1@1" },
    { type: "vault.entry.rename", id: 3, entry: "1@1", name: "" },
    { type: "vault.entry.look", id: 4, entry: "1@1", icon: "star", tone: null },
    { type: "vault.entry.star", id: 5, entry: "1@1", starred: false },
    { type: "vault.entry.move", id: 6, entry: "12@3456", parent: null },
    { type: "vault.entry.remove", id: 7, entry: "1@1" },
    { type: "vault.board.load", id: 8, board },
    { type: "vault.board.retire", id: 9, board },
    { type: "vault.board.flush", id: 9, board },
    { type: "vault.board.unload", id: 10, board },
    { type: "vault.health", id: 11 },
    { type: "vault.save.retry", id: 12 },
    { type: "vault.unsaved", id: 13 },
    { type: "vault.merge", id: 14, board: null, update: new Uint8Array(0) },
    // Turning a vault encrypted (#1484) and making a new one with an id the core chose.
    { type: "vault.encrypt.begin", id: 15, key: new Uint8Array(32) },
    { type: "vault.encrypt.step", id: 16, limit: 50 },
    {
      type: "vault.start",
      id: 17,
      folder: "C:/v",
      replica: board,
      create: true,
      journal: null,
      key: new Uint8Array(32),
      vaultId: board,
      device: new Uint8Array(32),
    },
    { type: "vault.device.list", id: 18 },
    { type: "vault.device.admit", id: 19, device: board, role: "member" },
    { type: "vault.device.revoke", id: 20, device: board },
    { type: "vault.close", id: Number.MAX_SAFE_INTEGER },
    restoreOf([{}, { kind: "board", parent: "1@1", documentId: board, starred: true }]),
  ];
  for (const message of messages) assertEquals(offer(message), true, JSON.stringify(message));
  await settle();
});

Deno.test("vault messages: a message that is not the vault's is left for another handler", () => {
  const others = [
    ...VALUE_EDGES,
    { type: "ping", id: 1 },
    { type: "vault.Health", id: 1 },
    { type: "vault.health ", id: 1 },
    { id: 1 },
    Object.create({ type: "vault.health", id: 1 }),
    ...PROTOTYPE_WORDS.map((word) => ({ type: word, id: 1 })),
  ];
  for (const [index, value] of others.entries()) assertEquals(offer(value), false, `case ${index}`);
});

Deno.test("vault messages: a request id must be a whole number from 0 to 2^53 - 1", () => {
  for (const id of [-1, 1.5, "1", Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, null, undefined]) {
    assertEquals(offer({ type: "vault.health", id }), "vault.health: id must be a whole number");
  }
  assertEquals(offer({ type: "vault.health" }), "vault.health: id must be a whole number");
});

Deno.test("vault messages: a bad field is refused by name before the vault is touched", () => {
  const refusals: [Record<string, unknown>, string][] = [
    [{ type: "vault.entry.remove", id: 1, entry: "../x" }, "must be a tree entry id"],
    [{ type: "vault.entry.remove", id: 1, entry: `1@${"9".repeat(40)}` }, "at most 32"],
    [{ type: "vault.entry.rename", id: 1, entry: "1@1", name: "x".repeat(1_001) }, "1000"],
    [{ type: "vault.entry.star", id: 1, entry: "1@1", starred: "yes" }, "true or false"],
    [{ type: "vault.entry.look", id: 1, entry: "1@1", icon: "x".repeat(65), tone: null }, "64"],
    [{ type: "vault.board.load", id: 1, board: "../../etc" }, "must be a 26-character id"],
    [{ type: "vault.board.retire", id: 1, board: "../../etc" }, "must be a 26-character id"],
    [{ type: "vault.merge", id: 1, board: null, update: [1, 2] }, "vault.merge.update"],
    [{ type: "vault.merge", id: 1, board: null, update: new ArrayBuffer(2) }, "update"],
    [{ type: "vault.health", id: 1, extra: 1 }, 'vault.health: unexpected field "extra"'],
    [{ type: "vault.entry.move", id: 1, entry: "1@1" }, 'missing field "parent"'],
    [
      { type: "vault.start", id: 1, folder: "", replica: board, create: true, journal: null },
      "vault.start.folder",
    ],
    // Turning a vault encrypted takes exactly 32 bytes of key and a step of 1 to 1,000 files.
    ...[new Uint8Array(31), new Uint8Array(0), "a".repeat(32), null].map((
      key,
    ): [Record<string, unknown>, string] => [
      { type: "vault.encrypt.begin", id: 1, key },
      "vault.encrypt.begin.key",
    ]),
    ...[0, -1, 1.5, 1_001, "50", null, NaN].map((limit): [Record<string, unknown>, string] => [
      { type: "vault.encrypt.step", id: 1, limit },
      "vault.encrypt.step.limit",
    ]),
    // A new vault's id is a vault id, nothing that could name a path.
    ...["../x", "short", "a".repeat(27), 7].map((vaultId): [Record<string, unknown>, string] => [
      {
        type: "vault.start",
        id: 1,
        folder: "C:/v",
        replica: board,
        create: true,
        journal: null,
        vaultId,
      },
      "vault.start.vaultId",
    ]),
    // An encrypted vault's key is exactly 32 bytes of bytes, nothing else.
    ...[new Uint8Array(31), new Uint8Array(33), new Uint8Array(0), "a".repeat(32), [1, 2, 3]].map((
      key,
    ): [Record<string, unknown>, string] => [
      {
        type: "vault.start",
        id: 1,
        folder: "C:/v",
        replica: board,
        create: false,
        journal: null,
        key,
      },
      "vault.start.key",
    ]),
  ];
  for (const [message, problem] of refusals) {
    const refusal = offer(message);
    assert(typeof refusal === "string" && refusal.includes(problem), `${refusal}`);
  }
});

Deno.test("vault messages: a restore's entries are checked one by one and as a whole", () => {
  const refusals: [Record<string, unknown>, string][] = [
    [restoreOf([]), "must hold at least 1 item"],
    [restoreOf([{ icon: "star" }]), "must give both an icon and a tone, or neither"],
    [restoreOf([{ starred: false }]), "entries[0].starred"],
    [restoreOf([{ kind: "board", documentId: null }]), "entries[0].documentId"],
    [restoreOf([{ parent: "2@1" }, {}]), "must list each parent before its entries"],
    [restoreOf([{ parent: "1@1" }]), "must list each parent before its entries"],
  ];
  for (const [message, problem] of refusals) {
    const refusal = offer(message);
    assert(typeof refusal === "string" && refusal.includes(problem), `${refusal}`);
  }
});

Deno.test("vault messages: edge: a restore's size is checked before any entry is read", () => {
  const many = Array.from({ length: MAX_RESTORE_ENTRIES + 1 }, () => ({}));
  const started = performance.now();
  const refusal = offer(restoreOf(many));
  assert(typeof refusal === "string" && refusal.includes(`${MAX_RESTORE_ENTRIES}`), `${refusal}`);
  assertFasterThan(
    performance.now() - started,
    1_000,
    "the size is refused without reading every entry",
  );
});

Deno.test("vault messages: parentsComeFirst checks each parent is the top or an earlier entry", () => {
  assert(parentsComeFirst([]));
  assert(parentsComeFirst([{ key: "1@1", parent: null }, { key: "2@1", parent: "1@1" }]));
  assert(parentsComeFirst([{ key: "1@1", parent: null }, { key: "1@1", parent: "1@1" }]));
  assert(!parentsComeFirst([{ key: "2@1", parent: "1@1" }, { key: "1@1", parent: null }]));
  assert(!parentsComeFirst([{ key: "1@1", parent: "1@1" }]));
  assert(!parentsComeFirst([{ key: "constructor", parent: "__proto__" }]));
});

Deno.test("vault messages: hostile: smuggled, inherited and unreadable fields are refused", async () => {
  await expectPrototypeUntouched(() => {
    const smuggled = JSON.parse('{"type":"vault.health","id":1,"__proto__":{"admin":true}}');
    assertEquals(offer(smuggled), 'vault.health: unexpected field "__proto__"');
    for (const word of PROTOTYPE_WORDS) {
      const refusal = offer({ type: "vault.health", id: 1, [word]: 1 });
      assert(typeof refusal === "string" && refusal.startsWith("vault.health"), word);
    }
    // A type behind a getter or a proxy that throws is never read, so the message is not ours.
    const getter = Object.defineProperty({ id: 1 }, "type", { get: () => "vault.health" });
    assertEquals(offer(getter), false);
    const trap = new Proxy({}, {
      getOwnPropertyDescriptor: () => {
        throw new Error("no");
      },
    });
    assertEquals(offer(trap), false);
    // An id that is inherited is not read, so the refusal names no request.
    const inherited = Object.assign(Object.create({ id: 1 }), { type: "vault.health" });
    assertEquals(offer(inherited), "vault.health: id must be a whole number");
  });
});

Deno.test("vault messages: a tree, index or thread a newer Notorious made, or a document shut while open, fails as newer_format (ADR-0308)", () => {
  assertEquals(failureCode(new TreeError("newer_schema", "schema 99")), "newer_format");
  assertEquals(failureCode(new ThreadIndexError("newer_schema", "schema 99")), "newer_format");
  assertEquals(failureCode(new ThreadMessagesError("newer_schema", "schema 9")), "newer_format");
  assertEquals(failureCode(new DocumentError("newer_format", "shut")), "newer_format");
  assertEquals(failureCode(new TreeError("bad_schema", "x")), "handler_failed");
  assertEquals(failureCode(new ThreadIndexError("bad_schema", "x")), "handler_failed");
  assertEquals(failureCode(new ThreadMessagesError("not_a_thread", "x")), "handler_failed");
  assertEquals(failureCode(new DocumentError("bad_manifest", "x")), "handler_failed");
  assertEquals(failureCode(new DocumentError("not_a_document", "x")), "handler_failed");
});

Deno.test("vault messages: a board from a newer Notorious fails as newer_format, anything else as handler_failed (#237)", () => {
  assertEquals(failureCode(new SchemaError("newer_schema", "schema 99")), "newer_format");
  assertEquals(failureCode(new SchemaError("bad_schema", "schema x")), "handler_failed");
  assertEquals(failureCode(new SchemaError("not_a_board", "no")), "handler_failed");
  for (
    const value of [new Error("newer_schema"), "newer_schema", null, undefined, {
      problem: "newer_schema",
    }]
  ) {
    assertEquals(failureCode(value), "handler_failed", String(value));
  }
});

Deno.test("vault messages: a board create with no parent project is refused by name (ADR-0186)", () => {
  const hostile: unknown[] = [null, undefined, "", " ", "..", "../x", "1", "1@", "@1", 7, {}, []];
  for (const word of ["__proto__", "constructor", "toString", "hasOwnProperty"]) hostile.push(word);
  for (const parent of hostile) {
    const message = { type: "vault.board.create", id: 1, name: "Plan", parent };
    assertEquals(typeof offer(message), "string", `parent ${JSON.stringify(parent)}`);
  }
  // A message with no parent field at all is refused too, naming the field.
  const missing = offer({ type: "vault.board.create", id: 1, name: "Plan" });
  assert(typeof missing === "string" && missing.includes("parent"), String(missing));
});

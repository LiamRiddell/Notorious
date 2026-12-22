import { assert, assertEquals } from "@std/assert";
import {
  expectPrototypeUntouched,
  NUMERIC_EDGES,
  PROTOTYPE_WORDS,
  TEXT_EDGES,
  VALUE_EDGES,
} from "#test-kit";
import {
  errorReply,
  isMessageId,
  MAX_MESSAGE_LENGTH,
  parseWorkerReply,
  parseWorkerRequest,
  readMessageId,
} from "../module.ts";

const PERMISSIONS = {
  read: "restricted",
  write: "restricted",
  net: "restricted",
  env: "restricted",
  run: "restricted",
  ffi: "restricted",
  sys: "restricted",
} as const;
const PONG = { type: "pong", id: 7, role: "board", protocol: 1, permissions: PERMISSIONS } as const;

Deno.test("parseWorkerRequest reads a ping", () => {
  assertEquals(parseWorkerRequest({ type: "ping", id: 1 }), {
    ok: true,
    value: { type: "ping", id: 1 },
  });
});

Deno.test("parseWorkerRequest accepts the id boundaries 0 and 2^53 - 1", () => {
  assert(parseWorkerRequest({ type: "ping", id: 0 }).ok);
  assert(parseWorkerRequest({ type: "ping", id: Number.MAX_SAFE_INTEGER }).ok);
});

Deno.test("parseWorkerRequest refuses every id that is not a safe whole number", () => {
  for (const id of NUMERIC_EDGES.filter((edge) => !(Number.isSafeInteger(edge) && edge >= 0))) {
    const result = parseWorkerRequest({ type: "ping", id });
    assert(!result.ok, `id ${id} was accepted`);
    assertEquals(result.problem.code, "invalid_message");
  }
  assert(!parseWorkerRequest({ type: "ping", id: "1" }).ok);
});

Deno.test("parseWorkerRequest names an unknown type, cut to 64 characters", () => {
  const result = parseWorkerRequest({ type: "x".repeat(10_000), id: 1 });
  assert(!result.ok);
  assertEquals(result.problem.code, "unknown_type");
  assert(result.problem.message.length < 120);
});

Deno.test("parseWorkerRequest refuses values of every other shape without throwing", () => {
  for (const value of VALUE_EDGES) {
    const result = parseWorkerRequest(value);
    assert(!result.ok, `accepted ${Deno.inspect(value)}`);
  }
});

Deno.test("parseWorkerRequest refuses an extra field, including a smuggled __proto__", async () => {
  await expectPrototypeUntouched(() => {
    assert(!parseWorkerRequest({ type: "ping", id: 1, extra: true }).ok);
    const smuggled = JSON.parse('{"type":"ping","id":1,"__proto__":{"polluted":true}}');
    const result = parseWorkerRequest(smuggled);
    assert(!result.ok);
    assert(result.problem.message.includes("__proto__"));
  });
});

Deno.test("parseWorkerRequest refuses prototype words as the type and as keys", () => {
  for (const word of PROTOTYPE_WORDS) {
    assert(!parseWorkerRequest({ type: word, id: 1 }).ok);
    assert(!parseWorkerRequest(JSON.parse(`{"type":"ping","id":1,"${word}":1}`)).ok);
  }
});

Deno.test("parseWorkerRequest refuses a class instance and an inherited field", () => {
  class Ping {
    type = "ping";
    id = 1;
  }
  assert(!parseWorkerRequest(new Ping()).ok);
  assert(!parseWorkerRequest(Object.create({ type: "ping", id: 1 })).ok);
});

Deno.test("parseWorkerReply reads a pong and an error", () => {
  assertEquals(parseWorkerReply(PONG), { ok: true, value: PONG });
  const error = { type: "error", id: null, code: "timeout", message: "late" } as const;
  assertEquals(parseWorkerReply(error), { ok: true, value: error });
});

Deno.test("parseWorkerReply refuses a pong with a missing, extra or unknown permission", () => {
  const { sys: _sys, ...missing } = PERMISSIONS;
  assert(!parseWorkerReply({ ...PONG, permissions: missing }).ok);
  assert(!parseWorkerReply({ ...PONG, permissions: { ...PERMISSIONS, hrtime: "full" } }).ok);
  assert(!parseWorkerReply({ ...PONG, permissions: { ...PERMISSIONS, read: "granted" } }).ok);
});

Deno.test("parseWorkerReply refuses a pong with a bad role or protocol", () => {
  for (const role of ["core ", "Board", "", "__proto__", ...TEXT_EDGES.slice(0, 5)]) {
    assert(!parseWorkerReply({ ...PONG, role }).ok, `role ${role}`);
  }
  for (const protocol of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "1"]) {
    assert(!parseWorkerReply({ ...PONG, protocol }).ok, `protocol ${String(protocol)}`);
  }
});

Deno.test("parseWorkerReply refuses an error message over the length limit", () => {
  const long = {
    type: "error",
    id: 1,
    code: "timeout",
    message: "x".repeat(MAX_MESSAGE_LENGTH + 1),
  };
  assert(!parseWorkerReply(long).ok);
  assert(parseWorkerReply({ ...long, message: "x".repeat(MAX_MESSAGE_LENGTH) }).ok);
});

Deno.test("errorReply cuts a long message to the limit", () => {
  assertEquals(errorReply(1, "timeout", "x".repeat(10_000)).message.length, MAX_MESSAGE_LENGTH);
});

Deno.test("isMessageId and readMessageId agree on every edge", () => {
  for (const edge of NUMERIC_EDGES) {
    assertEquals(readMessageId({ id: edge }) !== null, isMessageId(edge));
  }
  assertEquals(readMessageId(null), null);
  assertEquals(readMessageId({ id: 3 }), 3);
  assertEquals(readMessageId(Object.create({ id: 3 })), null);
});

Deno.test("parseWorkerReply names the field at fault by its path", () => {
  const result = parseWorkerReply({ ...PONG, permissions: { ...PERMISSIONS, net: "granted" } });
  assertEquals(result, {
    ok: false,
    problem: {
      code: "invalid_message",
      message: "pong.permissions.net: must be one of full, restricted",
    },
  });
  const extra = parseWorkerRequest({ type: "ping", id: 1, di: 2 });
  assertEquals(extra, {
    ok: false,
    problem: { code: "invalid_message", message: 'ping: unexpected field "di"' },
  });
});

Deno.test("errorReply never breaks a character in two, so its reply reads back", () => {
  const pair = String.fromCodePoint(0x1d4b3);
  const cut = errorReply(1, "timeout", "x".repeat(MAX_MESSAGE_LENGTH - 1) + pair);
  assertEquals(cut.message.length, MAX_MESSAGE_LENGTH - 1);
  assert(parseWorkerReply(cut).ok);
  const broken = errorReply(null, "closed", "a\uD800b");
  assertEquals(broken.message, "a�b");
  assert(parseWorkerReply(broken).ok);
  assert(!parseWorkerReply({ ...broken, message: "a\uD800b" }).ok);
});

Deno.test("readMessageId: hostile: a throwing proxy or a getter-only id gives null", () => {
  const trap = new Proxy({}, {
    has() {
      throw new Error("trap");
    },
  });
  assertEquals(readMessageId(trap), null);
  assertEquals(readMessageId([3]), null);
  assertEquals(readMessageId({ id: -0 }), 0);
  assert(!parseWorkerRequest(trap).ok);
});

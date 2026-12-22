/**
 * @module
 *
 * Tests of the JSON-RPC reader, now written with `@notorious/validation` schemas: each field is
 * read in the order JSON-RPC defines, every refusal is an invalid-request response with the id
 * when one could be read, and hostile messages are refused without changing any prototype.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { ERRORS, type Incoming, readIncoming } from "../module.ts";

/**
 * The id and message of an invalid request, or the kind of anything else.
 */
function refusal(incoming: Incoming): string {
  if (incoming.kind !== "invalid") return incoming.kind;
  const response = incoming.response;
  if (!("error" in response)) return "invalid without an error";
  assertEquals(response.error.code, ERRORS.invalidRequest);
  return `${JSON.stringify(response.id)} ${response.error.message}`;
}

Deno.test("json-rpc reader: each field's refusal names it, with the id once it is read", () => {
  assertEquals(refusal(readIncoming("ping")), "null a message is one JSON-RPC object");
  assertEquals(refusal(readIncoming({ id: 1, method: "ping" })), 'null jsonrpc must be "2.0"');
  assertEquals(
    refusal(readIncoming({ jsonrpc: "2.0", id: null, method: "ping" })),
    "null id must be text or a whole number",
  );
  assertEquals(refusal(readIncoming({ jsonrpc: "2.0" })), "null a message needs a method");
  assertEquals(
    refusal(readIncoming({ jsonrpc: "2.0", id: 7, method: 5 })),
    "7 method must be a short name",
  );
  assertEquals(
    refusal(readIncoming({ jsonrpc: "2.0", id: "a", method: "ping", params: [1] })),
    '"a" params must be an object',
  );
  assertEquals(
    refusal(readIncoming({ jsonrpc: "2.0", method: "note", params: "x" })),
    "null params must be an object",
  );
});

Deno.test("json-rpc reader: requests keep their id, method and parameters", () => {
  const params = { name: "board.block.move", arguments: { x: 1 } };
  assertEquals(readIncoming({ jsonrpc: "2.0", id: "call-1", method: "tools/call", params }), {
    kind: "request",
    request: { id: "call-1", method: "tools/call", params },
  });
  assertEquals(readIncoming({ jsonrpc: "2.0", id: -0, method: "ping" }), {
    kind: "request",
    request: { id: 0, method: "ping", params: {} },
  });
  assertEquals(
    readIncoming({ jsonrpc: "2.0", id: Number.MAX_SAFE_INTEGER, method: "ping" }).kind,
    "request",
  );
  assertEquals(
    readIncoming({ jsonrpc: "2.0", id: Number.MAX_SAFE_INTEGER + 1, method: "ping" }).kind,
    "invalid",
  );
});

Deno.test("json-rpc reader: hostile: prototype names in a message or its parameters", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of ["__proto__", "constructor", "prototype"]) {
      const top = JSON.parse(`{"jsonrpc":"2.0","id":1,"method":"ping",${JSON.stringify(word)}:{}}`);
      assertEquals(refusal(readIncoming(top)), "null a message is one JSON-RPC object", word);
      const inside = JSON.parse(
        `{"jsonrpc":"2.0","id":1,"method":"ping","params":{${JSON.stringify(word)}:{"a":1}}}`,
      );
      assertEquals(refusal(readIncoming(inside)), "1 params must be an object", word);
    }
    for (const word of PROTOTYPE_WORDS) {
      const named = readIncoming({ jsonrpc: "2.0", id: word, method: word });
      assertEquals(named.kind, "request", word);
    }
  });
});

Deno.test("json-rpc reader: hostile: oversized ids, methods and parameter lists", () => {
  const manyParams = Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`p${i}`, i]));
  assertEquals(
    refusal(readIncoming({ jsonrpc: "2.0", id: 1, method: "ping", params: manyParams })),
    "1 params must be an object",
  );
  assertEquals(
    refusal(readIncoming({ jsonrpc: "2.0", id: "x".repeat(10_000), method: "ping" })),
    "null id must be text or a whole number",
  );
  const method = "m".repeat(1_000_000);
  assertEquals(
    refusal(readIncoming({ jsonrpc: "2.0", id: 2, method })),
    "2 method must be a short name",
  );
});

Deno.test("json-rpc reader: edge: a response from the client is noticed and set aside", () => {
  assertEquals(readIncoming({ jsonrpc: "2.0", id: 3, error: { code: 1 } }), { kind: "response" });
  const lonely = readIncoming({ jsonrpc: "2.0", id: 3 });
  assertEquals(lonely, { kind: "response" });
  assert(readIncoming({ jsonrpc: "2.0", method: "x", params: {} }).kind === "notification");
});

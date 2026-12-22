/**
 * @module
 * The MCP gateway's errors are typed (#1285, ADR-0321): a board connection that did not open is
 * an InvalidOperationError keeping the server's refusal code as its `reason`, a thread tool
 * outside the agent's scope is an UnauthorizedError, and an Origin or a body that does not read
 * is refused as before, with no catch left that drops what it caught.
 */
import { assertEquals, assertInstanceOf } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { InvalidOperationError, toWire, UnauthorizedError } from "@notorious/validation/errors";
import { ConnectionError, refuseOutsider, ThreadToolRefusal } from "../module.ts";
import { parseBody } from "../src/http.ts";
import { fromWire } from "@notorious/validation/errorReports";

const PORT = 47_821;

/**
 * A request to the endpoint from `origin`, or with no Origin when it is null.
 */
function from(origin: string | null): Request {
  const headers = new Headers({ host: `127.0.0.1:${PORT}` });
  if (origin !== null) headers.set("origin", origin);
  return new Request(`http://127.0.0.1:${PORT}/mcp`, { headers });
}

Deno.test("typed errors: a connection refused keeps the server's code as its reason", () => {
  const error = new ConnectionError("not_ready", "the session has ended");
  assertInstanceOf(error, InvalidOperationError);
  assertEquals(
    [error.code, error.name, error.reason, error.message],
    ["agent.connection-refused", "ConnectionError", "not_ready", "the session has ended"],
  );
  assertEquals(error.part, "agent");
  assertEquals(error.severity, "refusal");
  const read = fromWire(toWire(error));
  assertInstanceOf(read, InvalidOperationError);
  assertEquals(read.name, "ConnectionError");
});

Deno.test("typed errors: a thread tool outside the scope is an UnauthorizedError", () => {
  const error = new ThreadToolRefusal("you may read only your own thread");
  assertInstanceOf(error, UnauthorizedError);
  assertEquals([error.code, error.name], ["agent.thread-refused", "ThreadToolRefusal"]);
  assertEquals(error.message, "you may read only your own thread");
});

Deno.test("typed errors: hostile: an Origin that is no URL, or names another host, is refused", () => {
  assertEquals(refuseOutsider(from(null), PORT), null);
  assertEquals(refuseOutsider(from(`http://localhost:${PORT}`), PORT), null);
  for (
    const origin of [
      "not a url",
      "null",
      "http://",
      "https://[::1",
      "https://evil.example",
      // A header holds only bytes, so the edges that are not ASCII cannot be sent.
      ...TEXT_EDGES.filter((edge) => /^[ -~]*$/.test(edge)),
    ]
  ) {
    assertEquals(refuseOutsider(from(origin), PORT)?.status, 403, origin);
  }
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(refuseOutsider(from(word), PORT)?.status, 403, word);
  }
});

Deno.test("typed errors: hostile: a body that is not UTF-8 or not JSON is a parse error, never a throw", async () => {
  const refusals = [new Uint8Array([0xff, 0xfe, 0x7b]), new TextEncoder().encode('{"a":')];
  for (const bytes of refusals) {
    const answer = parseBody(bytes);
    assertInstanceOf(answer, Response);
    assertEquals((await answer.json()).error.code, -32700);
  }
  assertEquals(parseBody(new TextEncoder().encode('{"a":1}')), { value: { a: 1 } });
  assertEquals(parseBody(new Uint8Array()) instanceof Response, true);
});

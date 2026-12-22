/**
 * @module
 * The version `initialize` reports in `serverInfo`: the one the app says it is, so an
 * agent reads what a person reads in About; the placeholder only when the gateway is not told.
 * Boundary: a version that is empty or long, and one that looks like markup, is passed on as text.
 */
import { assertEquals, assertNotEquals } from "@std/assert";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { GATEWAY_VERSION, McpGateway } from "../module.ts";

/**
 * A board connection that never answers: these tests reach no board.
 */
function connect(): Transport {
  const [, client] = inProcessPair();
  return client;
}

/**
 * The `serverInfo.version` a gateway told `version` answers an `initialize` with.
 */
function reported(version: string | undefined): unknown {
  const gateway = new McpGateway({
    boards: { list: () => [] },
    connect,
    ...(version === undefined ? {} : { version }),
  });
  const { response } = gateway.initialize(
    { scope: { readOnly: true, boards: "all" } },
    { id: 1, method: "initialize", params: {} },
  );
  const result = "result" in response ? response.result : null;
  const server = typeof result === "object" && result !== null && "serverInfo" in result
    ? result.serverInfo
    : null;
  return typeof server === "object" && server !== null && "version" in server
    ? server.version
    : null;
}

Deno.test("server version: the version the app gives is the one an agent is told", () => {
  assertEquals(reported("0.35.4"), "0.35.4");
});

Deno.test("server version: a gateway not told one reports the placeholder, never the old 0.5.0", () => {
  assertEquals(reported(undefined), GATEWAY_VERSION);
  assertNotEquals(reported(undefined), "0.5.0");
});

Deno.test("server version: hostile: odd text is passed on as the text it is", () => {
  for (const odd of ["", "<script>1</script>", "9".repeat(500), "1.0\r\nX-Header: a"]) {
    assertEquals(reported(odd), odd);
  }
});

/**
 * @module
 * The gateway the core makes for agents reports the app's own version in `serverInfo`,
 * the one `APP_VERSION` holds, not a number of its own.
 */
import { assertEquals, assertNotEquals } from "@std/assert";
import { inProcessPair } from "@notorious/protocol";
import { APP_VERSION, createAgentGateway, FULL_ACCESS } from "../module.ts";

Deno.test("agent gateway: serverInfo.version is the app's version", () => {
  const gateway = createAgentGateway({
    boards: { list: () => [] },
    connect: () => inProcessPair()[1],
  });
  const { response } = gateway.initialize(FULL_ACCESS, {
    id: 1,
    method: "initialize",
    params: {},
  });
  const result = "result" in response ? response.result : null;
  const server = typeof result === "object" && result !== null && "serverInfo" in result
    ? result.serverInfo
    : null;
  const version = typeof server === "object" && server !== null && "version" in server
    ? server.version
    : null;
  assertEquals(version, APP_VERSION);
  assertNotEquals(version, "0.5.0");
});

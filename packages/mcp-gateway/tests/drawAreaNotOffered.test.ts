/**
 * @module
 * Draw an area is a person's view command (`app.export.draw_area`, #1735): an agent is never
 * offered it and a call to it is refused, since an agent never drives the person's screen
 * (ADR-0051). An agent exports a part of a board with `area` on the export tools instead.
 */
import { assert, assertEquals } from "@std/assert";
import { inProcessPair } from "@notorious/protocol";
import { VIEW_COMMANDS } from "@notorious/commands";
import { AgentSession, McpGateway } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A gateway whose boards never answer: the tests here never reach one.
 */
function silentGateway(): McpGateway {
  return new McpGateway({
    boards: { list: () => [{ id: BOARD, name: "Trip" }] },
    connect: () => inProcessPair()[1],
  });
}

Deno.test("an agent with every right is not offered the view command that draws an area, and is refused it", async () => {
  const gateway = silentGateway();
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Agent" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  // It is a view command, which is why it is never offered.
  const command = VIEW_COMMANDS.find((known) => known.name === "app.export.draw_area");
  assertEquals(command?.kind, "view");
  const listed = await gateway.handle(session, {
    kind: "request",
    request: { id: 2, method: "tools/list", params: {} },
  });
  assert(listed !== null && "result" in listed);
  const names = JSON.stringify(listed.result);
  assert(!names.includes("app_export_draw_area"));
  // The list is not empty: other tools are offered, so the absence is the command's own.
  assert(names.includes("board_"));
  const called = await gateway.handle(session, {
    kind: "request",
    request: {
      id: 3,
      method: "tools/call",
      params: { name: "app_export_draw_area", arguments: { board: BOARD } },
    },
  });
  assert(called !== null);
  assert("error" in called || JSON.stringify(called.result).includes('isError":true'));
  await gateway.closeAll();
});

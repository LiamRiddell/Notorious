/**
 * @module
 * Agents see only the tools of the plugins that are on (ADR-0357): a hidden feature has no tool in
 * the list, calling it by name or inside a batch is refused before anything reaches a board, an
 * add of a block whose kind's plugin is off is refused by name, and every client is told to list its
 * tools again when a plugin is turned on or off.
 */
import "#every-plugin-model";
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { inProcessPair } from "@notorious/protocol";
import { createPluginRegistry } from "@notorious/commands";
import { PluginHost } from "@notorious/plugins";
import { AgentSession, McpGateway } from "../module.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * The call of `board_batch` that moves a block and then runs `command`.
 */
function batchWith(command: string): { name: string; arguments: Record<string, unknown> } {
  const commands = [
    { command: "board.block.move", input: { id: "a", x: 1, y: 1 } },
    { command, input: {} },
  ];
  return { name: "board_batch", arguments: { board: BOARD, commands } };
}

/**
 * Whether a batch entry's name is the form of a command's, so the gateway can name its place.
 */
function namesACommand(name: string): boolean {
  return name.includes(".") && !PROTOTYPE_WORDS.includes(name);
}

/**
 * A gateway over a registry that follows a plugin host, a session with the widest scope, the
 * messages the session's client is sent and a count of the boards anything tried to reach.
 */
function setUp() {
  const host = new PluginHost();
  const notices: string[] = [];
  const connected: string[] = [];
  const gateway = new McpGateway({
    registry: createPluginRegistry(host),
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: (board) => {
      connected.push(board);
      return inProcessPair()[1];
    },
  });
  // The session is the widest an agent may have, so only a hidden feature can refuse a call.
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, (message) => notices.push(String(message["method"])));
  let next = 2;
  const ask = async (method: string, params: Record<string, unknown>): Promise<string> =>
    JSON.stringify(
      await gateway.handle(session, {
        kind: "request",
        request: { id: next++, method, params },
      }),
    );
  return { host, gateway, notices, connected, ask };
}

Deno.test("a default build offers no tool of a held plugin, and keeps the core's and every shipped one's", async () => {
  const { gateway, ask } = setUp();
  const listed = await ask("tools/list", {});
  // Every shipped plugin starts on and the held ones stay off (ADR-0424): tables, voting.
  // The core registry's tools of a shipped plugin (the connector's) are listed; a plugin
  // package's own commands (the sticky's, the comment's) are composed by the app, not here.
  for (const hidden of ["board_table_add", "board_vote_start"]) {
    assertFalse(listed.includes(`"${hidden}"`), hidden);
  }
  for (
    const kept of [
      "board_block_add",
      "board_block_move",
      "board_find",
      "board_list",
      "board_connector_add",
    ]
  ) {
    assert(listed.includes(`"${kept}"`), kept);
  }
  await gateway.closeAll();
});

Deno.test("turning a plugin on adds its tools and tells the client, turning it off takes them out and tells it again", async () => {
  const { host, gateway, notices, ask } = setUp();
  // Connectors start on (ADR-0424): off takes their tools out, on brings them back.
  host.set("connectors", false);
  assertEquals(notices, ["notifications/tools/list_changed"]);
  assertFalse((await ask("tools/list", {})).includes('"board_connector_add"'));
  host.set("connectors", true);
  assertEquals(notices.length, 2);
  assert((await ask("tools/list", {})).includes('"board_connector_add"'));
  host.set("connectors", true);
  assertEquals(notices.length, 2, "no change, no notice");
  // A held plugin does not turn on, so its tools stay out and no client is told of a change.
  host.set("tables", true);
  assertEquals(notices.length, 2, "a held plugin changes nothing");
  assertFalse((await ask("tools/list", {})).includes('"board_table_add"'));
  await gateway.closeAll();
});

Deno.test("calling a hidden tool by its name or its command's runs nothing and reaches no board", async () => {
  const { gateway, connected, ask } = setUp();
  for (
    const name of ["board_table_add", "board.table.add", "board_comment_add", "app_timer_start"]
  ) {
    const answer = await ask("tools/call", { name, arguments: { board: BOARD } });
    assert(answer.includes("error") || answer.includes("isError"), `${name}: ${answer}`);
  }
  assertEquals(connected, []);
  await gateway.closeAll();
});

Deno.test("a batch with a hidden command, or a prototype name for one, is refused whole before it is sent", async () => {
  const { gateway, connected, ask } = setUp();
  for (const command of ["board.table.add", "board.comment.add", ...PROTOTYPE_WORDS]) {
    const answer = await ask("tools/call", batchWith(command));
    assert(answer.includes("isError"), `${command}: ${answer}`);
    // A hidden command is named by its place; a name that is no command at all is refused by form.
    assertEquals(
      answer.includes("command 2"),
      namesACommand(command),
      `${command}: ${answer}`,
    );
  }
  assertEquals(connected, []);
  await gateway.closeAll();
});

Deno.test("an add of a block of a kind whose plugin is off is refused by name, and a note is not", async () => {
  const { host, gateway, connected, ask } = setUp();
  const block = (kind: string) => ({ board: BOARD, id: "b1", kind, x: 0, y: 0, w: 200, h: 100 });
  const refused = await ask("tools/call", { name: "board_block_add", arguments: block("table") });
  assert(refused.includes("not_allowed") && refused.includes("tables"), refused);
  assertEquals(connected, [], "nothing reached the board");
  const note = await ask("tools/call", { name: "board_block_add", arguments: block("note") });
  assertFalse(note.includes("need the"), "a note is not refused for its kind");
  // Tables are held (ADR-0424): asking for them on leaves a table refused.
  host.set("tables", true);
  const held = await ask("tools/call", { name: "board_block_add", arguments: block("table") });
  assert(held.includes("not_allowed") && held.includes("tables"), held);
  // A shipped plugin turned off refuses its kind by name, and turned on again allows it.
  host.set("stickies", false);
  const off = await ask("tools/call", { name: "board_block_add", arguments: block("sticky") });
  assert(off.includes("not_allowed") && off.includes("stickies"), off);
  assertEquals(connected, [], "nothing reached the board");
  host.set("stickies", true);
  const allowed = await ask("tools/call", { name: "board_block_add", arguments: block("sticky") });
  assertFalse(allowed.includes("need the stickies plugin"), allowed);
  await gateway.closeAll();
});

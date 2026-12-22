/**
 * @module
 * An agent cannot make a device fetch a web page (0.31.0 S5, ADR-0433 security review M3): the
 * link preview commands are the window's own, so none is in an agent's tool list, calling one by
 * its tool name or its command's name, alone or inside a batch, in any mode, is refused before it
 * reaches a board, and the link family's other window commands are no tools either.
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
 * A gateway, a session with the widest scope an agent may have, and a count of the boards
 * anything tried to reach.
 */
function setUp() {
  const connected: string[] = [];
  const gateway = new McpGateway({
    registry: createPluginRegistry(new PluginHost()),
    boards: { list: () => [{ id: BOARD, name: "Board" }] },
    connect: (board) => {
      connected.push(board);
      return inProcessPair()[1];
    },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  let next = 2;
  const ask = async (method: string, params: Record<string, unknown>): Promise<string> =>
    JSON.stringify(
      await gateway.handle(session, {
        kind: "request",
        request: { id: next++, method, params },
      }),
    );
  return { gateway, connected, ask };
}

/**
 * The commands that read a page or open a link, and so are the person's alone.
 */
const WINDOW_ONLY = [
  "app.link.preview",
  "app.link.preview.clear",
  "app.link.open",
  "app.link.follow",
  "app.board.open_link",
  "app.board.open_link_window",
];

Deno.test("an agent is offered no link preview tool, in any scope", async () => {
  const { gateway, ask } = setUp();
  const listed = await ask("tools/list", {});
  for (const name of WINDOW_ONLY) {
    assertFalse(listed.includes(`"${name.replaceAll(".", "_")}"`), name);
  }
  // No offered tool asks for a mode that fetches.
  assertFalse(/"mode"[^}]*"(?:auto|refresh)"/.test(listed), "no tool takes a fetching mode");
  await gateway.closeAll();
});

/**
 * The answer an agent gets for calling `name` with `mode`, by the tool name or the command's.
 */
async function calls(
  ask: (method: string, params: Record<string, unknown>) => Promise<string>,
  name: string,
  mode: string,
): Promise<string[]> {
  const answers: string[] = [];
  for (const called of [name.replaceAll(".", "_"), name]) {
    answers.push(
      await ask("tools/call", {
        name: called,
        arguments: { board: BOARD, href: "https://example.com/", mode },
      }),
    );
  }
  return answers;
}

Deno.test("an agent calling a preview command by either name, in any mode, runs nothing and reaches no board", async () => {
  const { gateway, connected, ask } = setUp();
  const modes = ["cached", "auto", "refresh", ...PROTOTYPE_WORDS, "", "<script>alert(1)</script>"];
  for (const name of WINDOW_ONLY) {
    for (const mode of modes) {
      for (const answer of await calls(ask, name, mode)) {
        assert(answer.includes("error") || answer.includes("isError"), `${name}: ${answer}`);
      }
    }
  }
  assertEquals(connected, []);
  await gateway.closeAll();
});

Deno.test("a batch with a preview command is refused whole before it is sent", async () => {
  const { gateway, connected, ask } = setUp();
  for (const command of WINDOW_ONLY) {
    const commands = [
      { command: "board.block.move", input: { id: "a", x: 1, y: 1 } },
      { command, input: { href: "https://example.com/", mode: "refresh" } },
    ];
    const answer = await ask("tools/call", {
      name: "board_batch",
      arguments: { board: BOARD, commands },
    });
    assert(answer.includes("isError"), `${command}: ${answer}`);
  }
  assertEquals(connected, []);
  await gateway.closeAll();
});

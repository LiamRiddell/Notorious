/**
 * @module
 * The voting plugin as the app composes it (ADR-0364, #1010): the commands its package hands the
 * core run a dot vote through the board's actor, end to end, as they did when they were the shared
 * packages' own; with the plugin off the core's registry has none of them, and each carries
 * `votes`, which keeps it from an agent that may only read. Hostile: a dot on a block that is not
 * on the board is refused.
 */
import "../plugins/modelJoin.ts";
import { assert, assertEquals } from "@std/assert";
import { createPluginRegistry, createRegistry } from "@notorious/commands";
import {
  CollaborationClient,
  CollaborationServer,
  inProcessPair,
} from "@notorious/collaboration-server";
import { Board } from "@notorious/model";
import { PluginHost } from "@notorious/plugins";
import { CORE_PLUGIN_PACKAGES } from "../plugins/core.ts";

const BOARD = "01JB8Q00000000000000000BRD";

Deno.test("the voting plugin's commands run a dot vote through the board's actor", async () => {
  const server = new CollaborationServer({ registry: createRegistry(CORE_PLUGIN_PACKAGES) });
  const board = Board.create();
  board.addBlock({ id: "a", kind: "sticky", x: 0, y: 0, w: 100, h: 100 });
  board.commit();
  server.openBoard(BOARD, board);
  const [serverEnd, clientEnd] = inProcessPair();
  server.connect(serverEnd);
  const client = new CollaborationClient(clientEnd);
  try {
    await client.hello({ kind: "person", name: "Ana" });
    await client.subscribe(BOARD);
    const started = await client.select(BOARD, "board.vote.start", { dots: 2 });
    assertEquals(started.type, "selected");
    assertEquals((await client.select(BOARD, "board.vote.place", { id: "a" })).type, "selected");
    const stray = await client.select(BOARD, "board.vote.place", { id: "gone" });
    assertEquals(stray.type, "refused", "a block that is not on the board takes no dot");
    const ended = await client.select(BOARD, "board.vote.end", {});
    assert(ended.type === "selected");
    assertEquals(server.board(BOARD)?.board?.block("a")?.votes, 1);
  } finally {
    server.close();
  }
});

Deno.test("with the voting plugin off, the core's registry has none of its commands", () => {
  // The developer switch opens the voting, which the public alpha holds back (ADR-0403).
  const host = new PluginHost({ openUnreleased: true });
  const registry = createPluginRegistry(host, CORE_PLUGIN_PACKAGES);
  assertEquals(registry.get("board.vote.start"), undefined);
  host.set("voting", true);
  const start = registry.selection("board.vote.start");
  assert(start !== undefined);
  // Each vote command takes part in the board's vote, which a reader may not run (the gateway).
  for (const name of ["start", "place", "take", "end", "cancel"]) {
    assertEquals(registry.selection(`board.vote.${name}`)?.votes, true, name);
  }
});

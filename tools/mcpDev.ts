/**
 * @module
 * A gateway to try agents against before the app opens vaults: `deno task mcp:dev` starts a
 * collaboration server with one generated board in memory and the MCP endpoint in front of
 * it on 127.0.0.1, then prints how to connect a client. Nothing is saved.
 */
// The generated board holds shapes, the shapes plugin's kind, so its model joins first (ADR-0368).
import "../apps/desktop/plugins/modelJoin.ts";
import { CollaborationServer } from "@notorious/collaboration-server";
import { DEFAULT_MCP_PORT } from "@notorious/mcp-gateway";
import { generateBoard } from "@notorious/model";
import { inProcessConnect, startAgentEndpoint } from "@notorious/core";
import { printLine } from "./terminal.ts";

/**
 * The demo board's id.
 */
const BOARD = "01JB8Q00000000000000000DEV";

if (import.meta.main) {
  const server = new CollaborationServer();
  server.openBoard(BOARD, generateBoard({ blocks: 200, seed: 1 }));
  const endpoint = startAgentEndpoint({
    connect: inProcessConnect(server),
    boards: { list: () => [{ id: BOARD, name: "Demo board" }] },
    port: Number(Deno.args[0] ?? DEFAULT_MCP_PORT),
  });
  printLine(
    [
      `The MCP endpoint is at ${endpoint.url}, serving one demo board (${BOARD}).`,
      "Connect a client over HTTP to that address, or over stdio with `deno task mcp:stdio`.",
      "For Claude Code: claude mcp add --transport http notorious " + endpoint.url,
      "Press Ctrl+C to stop. Nothing is saved.",
    ].join("\n"),
  );
}

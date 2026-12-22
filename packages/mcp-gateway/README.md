# @notorious/mcp-gateway

The local MCP endpoint agents connect to, its tools generated from the command registry. Each agent
session is a light record with its own name, scope, budget and collaboration connections.

May depend on: `@notorious/protocol`, `@notorious/commands` (see engineering.md).

## What is here

- `src/jsonRpc.ts`: reading JSON-RPC 2.0 messages.
- `src/gateway.ts`: sessions, `initialize`, and the MCP methods.
- `src/session.ts`: one agent's session: scope, budget, board connections.
- `src/boardConnection.ts`: a session's collaboration client for one board.
- `src/tools.ts`: the tools, and turning a tool call into a protocol request.
- `src/resources.ts`: boards, locks and activity as resources, with subscriptions.
- `src/http.ts`: the Streamable HTTP endpoint on 127.0.0.1 and its fence.
- `src/stdio.ts` and `stdioShim.ts`: the stdio shim (`deno task mcp:stdio`).

The design is in mcp.md and ADR-0015. `deno task mcp:dev` serves a demo board;
`deno task benchmark:mcp` measures fifty agents.

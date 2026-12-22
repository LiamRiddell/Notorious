# @notorious/mcp-code-mode

Code Mode for agents over MCP (ADR-0413). An agent whose key is in Code Mode works on boards by
writing one TypeScript script against a typed, searchable API of the commands its key may call,
instead of calling one tool per command. The idea and its terms (isolate, bindings, loader, no
outbound network) come from Cloudflare's post "Code Mode: the better way to use MCP".

May depend on: `@notorious/validation`, `@notorious/common`, `@notorious/protocol`,
`@notorious/commands`, `@notorious/plugins` and `@notorious/search/index`, the search index alone
(see engineering.md). `@notorious/mcp-gateway` and `@notorious/core` depend on it.

## What is here

- `src/schemaTypes.ts`: a command's JSON Schema written as TypeScript, with what repeats hoisted
  into named types and every description made safe inside a doc comment.
- `src/apiPaths.ts`: where each command sits in the API (`notorious.board(id).frame.wrap`,
  `notorious.vault.search`).
- `src/examples.ts`: one short usage example for each command, its own or made from its schema.
- `src/declarations.ts`: the declaration file for a session's commands, and describe's answer.
- `src/catalog.ts`: the catalog a session browses: search, describe and the namespace index.
- `src/preamble.ts`: the always-loaded preamble, the same bytes for the same commands.

`deno task code-mode:reference` writes `docs/reference/code-mode-api.md` from the registry, and a
test fails when the checked-in file is stale. The design is in mcp.md, Code Mode.

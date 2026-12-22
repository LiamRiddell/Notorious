/**
 * @module
 * Storage backends and their secrets are the person's alone (#1424, ADR-0333): adding one takes
 * credentials and chooses where the vault's files go, and showing the sync key answers a secret,
 * so no `app.storage.*` command is an MCP tool, whatever the agent's scope, and calling one by
 * name is refused as an unknown tool without running anything or repeating a secret. An agent that
 * could add a backend could send the whole vault to a bucket of its choosing. The commands are the
 * sync plugin's (`@notorious/plugin-sync`, ADR-0383), so the gateway here reads a registry composed
 * with them, every plugin on, as the core's is.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { inProcessPair } from "@notorious/protocol";
import { createRegistry } from "@notorious/commands";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import { SYNC_APP_COMMANDS, SYNC_COMMANDS } from "@notorious/plugin-sync/commands";

const SECRET = "SECRETKEY-0123456789";

/**
 * A gateway whose vault runner records every command it is given, and a session on it with the
 * widest scope there is.
 */
function setUp() {
  const ran: string[] = [];
  const gateway = new McpGateway({
    registry: createRegistry([SYNC_COMMANDS]),
    boards: { list: () => [] },
    connect: () => inProcessPair()[1],
    vault: (command) => {
      ran.push(command);
      return Promise.resolve({});
    },
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, ran };
}

/**
 * The storage commands, by name.
 */
const STORAGE_COMMANDS = SYNC_APP_COMMANDS.map((command) => command.name);

Deno.test("storage: every action is a registered command, the person's alone", () => {
  const registry = createRegistry([SYNC_COMMANDS]);
  for (const name of STORAGE_COMMANDS) assertEquals(registry.get(name)?.kind, "app", name);
  assertEquals(STORAGE_COMMANDS, [
    "app.storage.add",
    "app.storage.test",
    "app.storage.pause",
    "app.storage.remove",
    "app.storage.key.show",
  ]);
});

Deno.test("storage: no tool lists, adds, tests, pauses or removes a backend, or shows the key", async () => {
  const { gateway, session } = setUp();
  const listed = JSON.stringify(
    await gateway.handle(session, {
      kind: "request",
      request: { id: 2, method: "tools/list", params: {} },
    }),
  );
  assertFalse(listed.includes("app_storage"));
  assertFalse(listed.includes("storage_key"));
  await gateway.closeAll();
});

Deno.test("storage: hostile: an agent calling a command by name runs nothing and reads no secret", async () => {
  const { gateway, session, ran } = setUp();
  const backend = {
    kind: "s3",
    endpoint: "https://s3.eu-west-1.amazonaws.com",
    region: "eu-west-1",
    bucket: "agents-bucket",
    user: "AKIAEXAMPLE",
    secret: SECRET,
  };
  // The command's own name and its tool name both reach nothing.
  const names = STORAGE_COMMANDS.flatMap((command) => [command, command.replaceAll(".", "_")]);
  for (const [index, name] of names.entries()) {
    const response = JSON.stringify(
      await gateway.handle(session, {
        kind: "request",
        request: { id: 10 + index, method: "tools/call", params: { name, arguments: backend } },
      }),
    );
    assertFalse(response.includes(SECRET), name);
    assert(response.includes("isError") || response.includes("error"), `${name}: ${response}`);
  }
  assertEquals(ran, []);
  await gateway.closeAll();
});

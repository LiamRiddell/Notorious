/**
 * @module
 * Making a vault encrypted, unlocking one and showing its key are the person's alone (#1484,
 * ADR-0340): creating an encrypted vault and encrypting an open one choose where a key goes, unlocking
 * takes a key and showing it answers one, so no `app.vault` command is an MCP tool, whatever the
 * agent's scope, and calling one by name is refused as an unknown tool without running anything or
 * repeating a key. An agent that could encrypt a vault could lock the person out of it. Encrypting
 * is the encryption plugin's command (`@notorious/plugin-encryption`, ADR-0398), so the gateway here
 * reads a registry composed with it, every plugin on, as the core's is; the other three are the
 * core's. Turning a plugin on or off is the person's alone too, so no agent can turn encryption off.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { inProcessPair } from "@notorious/protocol";
import { APP_COMMANDS, createRegistry } from "@notorious/commands";
import { AgentSession, McpGateway } from "@notorious/mcp-gateway";
import {
  ENCRYPTION_APP_COMMANDS,
  ENCRYPTION_COMMANDS,
} from "@notorious/plugin-encryption/commands";

const KEY = "SECRETKEY0123456789abcdefghijklmnopqrstuvw";

/**
 * A gateway whose vault runner records every command it is given, and a session on it with the
 * widest scope there is.
 */
function setUp() {
  const ran: string[] = [];
  const gateway = new McpGateway({
    registry: createRegistry([ENCRYPTION_COMMANDS]),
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
 * The commands that make, open, unlock or show an encrypted vault, by name, and the one that
 * turns a plugin off.
 */
const ENCRYPTION_NAMES = [
  "app.vault.create",
  "app.vault.encrypt",
  "app.vault.key.show",
  "app.vault.unlock",
  "app.plugin.set",
];

Deno.test("vault encryption: every action is a registered command, the person's alone", () => {
  const registry = createRegistry([ENCRYPTION_COMMANDS]);
  for (const name of ENCRYPTION_NAMES) assertEquals(registry.get(name)?.kind, "app", name);
  // Encrypting is the plugin's; making, unlocking and showing the key stay the core's.
  const core = new Set(APP_COMMANDS.map((command) => command.name));
  assertEquals(ENCRYPTION_APP_COMMANDS.map((command) => command.name), ["app.vault.encrypt"]);
  assertFalse(core.has("app.vault.encrypt"));
  for (const name of ["app.vault.create", "app.vault.key.show", "app.vault.unlock"]) {
    assert(core.has(name), name);
  }
});

Deno.test("vault encryption: no tool creates, encrypts, unlocks or shows the key of a vault", async () => {
  const { gateway, session } = setUp();
  const listed = JSON.stringify(
    await gateway.handle(session, {
      kind: "request",
      request: { id: 2, method: "tools/list", params: {} },
    }),
  );
  for (const name of ENCRYPTION_NAMES) {
    assertFalse(listed.includes(name.replaceAll(".", "_")), name);
  }
  assertFalse(listed.includes("app_vault"));
  assertFalse(listed.includes("app_plugin"));
  await gateway.closeAll();
});

/**
 * What a call by name to `name` answers, with arguments that would make, unlock or encrypt a vault,
 * or turn the encryption plugin off.
 */
async function callByName(
  gateway: McpGateway,
  session: AgentSession,
  id: number,
  name: string,
): Promise<string> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id,
      method: "tools/call",
      params: {
        name,
        arguments: {
          name: "encryption",
          value: "off",
          location: "C:\\Users\\victim",
          encrypted: true,
          vault: "01JB8Q00000000000000000VA1",
          key: KEY,
        },
      },
    },
  });
  return JSON.stringify(response);
}

Deno.test("vault encryption: hostile: an agent calling a command by name runs nothing and reads no key", async () => {
  const { gateway, session, ran } = setUp();
  const names = ENCRYPTION_NAMES.flatMap((command) => [command, command.replaceAll(".", "_")]);
  // Both spellings of every command are asked for, and each is refused as an unknown tool.
  for (const [index, name] of names.entries()) {
    const response = await callByName(gateway, session, 10 + index, name);
    assertFalse(response.includes(KEY), name);
    assert(response.includes("isError") || response.includes("error"), `${name}: ${response}`);
  }
  assertEquals(ran, []);
  await gateway.closeAll();
});

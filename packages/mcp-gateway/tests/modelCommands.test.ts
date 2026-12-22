/**
 * @module
 * Providers, their keys and the model choices are the person's alone (#926, #1440, ADR-0207,
 * ADR-0539): `app.provider.add`, `try` and `key.replace` take a secret, `remove` deletes one,
 * `test` and `refresh` spend one, and `rename`, `app.model.favorite` and `app.agent.model.set`
 * change what the person chose, so none is an MCP tool, whatever the agent's scope, and calling one
 * by name is refused as an unknown tool without running anything.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { inProcessPair } from "@notorious/protocol";
import { AgentSession, McpGateway } from "../module.ts";
import { aiAgentRegistry } from "./aiAgentStandIns.ts";

/**
 * A gateway whose vault runner records every command it is given, and a session on it with the
 * widest scope there is.
 */
function setUp() {
  const ran: string[] = [];
  const gateway = new McpGateway({
    boards: { list: () => [] },
    connect: () => inProcessPair()[1],
    vault: (command) => {
      ran.push(command);
      return Promise.resolve({});
    },
    // The AI agent plugin's commands, on, so their absence from the tools is the gateway's doing.
    registry: aiAgentRegistry(),
  });
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope: { readOnly: false, boards: "all" } }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  return { gateway, session, ran };
}

Deno.test("models: no tool lists, adds or removes a model or its key", async () => {
  const { gateway, session } = setUp();
  const listed = await gateway.handle(session, {
    kind: "request",
    request: { id: 2, method: "tools/list", params: {} },
  });
  const names = JSON.stringify(listed);
  assertFalse(names.includes("app_model"));
  assertFalse(names.includes("app_provider"));
  assertFalse(names.includes("app_agent_model"));
  assertFalse(names.includes("model_add"));
  await gateway.closeAll();
});

/**
 * What a call of `name` with a key in its arguments is answered, as text.
 */
async function answerTo(gateway: McpGateway, session: AgentSession, id: number, name: string) {
  const model = { kind: "hosted", provider: "01JZ0000000000000000000000", model: "m" };
  const response = await gateway.handle(session, {
    kind: "request",
    request: {
      id,
      method: "tools/call",
      params: { name, arguments: { ...model, key: "SECRETKEY" } },
    },
  });
  return JSON.stringify(response);
}

Deno.test("models: calling the commands by name runs nothing and keeps the key out of the answer", async () => {
  const { gateway, session, ran } = setUp();
  let id = 10;
  // The tool name and the command name both reach nothing.
  const commands = [
    "provider.add",
    "provider.try",
    "provider.test",
    "provider.refresh",
    "provider.rename",
    "provider.remove",
    "provider.key.replace",
    "model.favorite",
    "agent.model.set",
    // The six commands of the models list that ADR-0539 retired are unknown tools too.
    "model.add",
    "model.remove",
    "model.test",
    "model.try",
    "model.default",
    "model.rename",
  ];
  const names = commands.flatMap((
    command,
  ) => [`app_${command.replaceAll(".", "_")}`, `app.${command}`]);
  for (const name of names) {
    const answer = await answerTo(gateway, session, id++, name);
    assertFalse(answer.includes("SECRETKEY"), name);
    assert(answer.includes("isError") || answer.includes("error"), `${name} is refused: ${answer}`);
  }
  assertEquals(ran, []);
  await gateway.closeAll();
});

/**
 * What a call of `name` with `args` is answered, as text.
 */
async function answerWith(
  gateway: McpGateway,
  session: AgentSession,
  id: number,
  name: string,
  args: Record<string, unknown>,
): Promise<string> {
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id, method: "tools/call", params: { name, arguments: args } },
  });
  return JSON.stringify(response);
}

Deno.test("keys: no tool unlocks the file the model keys are kept in, and a call by name runs nothing (#1462)", async () => {
  const { gateway, session, ran } = setUp();
  const listed = JSON.stringify(
    await gateway.handle(session, {
      kind: "request",
      request: { id: 2, method: "tools/list", params: {} },
    }),
  );
  assertFalse(listed.includes("app_keys"));
  let id = 40;
  for (const name of ["app_keys_unlock", "app.keys.unlock"]) {
    const answer = await answerWith(gateway, session, id++, name, {
      passphrase: "SECRETPASSPHRASE",
    });
    assertFalse(answer.includes("SECRETPASSPHRASE"), name);
    assert(answer.includes("isError") || answer.includes("error"), `${name} is refused: ${answer}`);
  }
  assertEquals(ran, []);
  await gateway.closeAll();
});

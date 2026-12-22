/**
 * @module
 * Command groups in a scope (ADR-0361): a scope without groups runs every command, one with
 * groups only the commands of those groups, the agent commands are a group of their own, and
 * asking for more access never widens the groups. A session keeps the id of the agent whose key
 * started it, and `closeAgents` hears it.
 */
import "#every-plugin-model";
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { AGENT_GROUPS, commandGroup } from "@notorious/commands";
import { inProcessPair } from "@notorious/protocol";
import { AgentSession, DEFAULT_BUDGET, McpGateway, type Scope, scopeRuns } from "../module.ts";

const EVENTS = { changed: () => {}, locksChanged: () => {} };

/**
 * A session for `scope`, connecting to nothing.
 */
function sessionFor(scope: Scope, agent?: string): AgentSession {
  return new AgentSession({
    name: "Scout",
    ...(agent === undefined ? {} : { agent }),
    scope,
    budget: DEFAULT_BUDGET,
    connect: () => inProcessPair()[1],
    events: EVENTS,
    now: 0,
  });
}

Deno.test("commandGroup: a command's group is its plugin, agents for the agent commands, else core", () => {
  assertEquals(commandGroup("board.block.add"), "core");
  assertEquals(commandGroup("board.comment.add"), "comments");
  assertEquals(commandGroup("board.table.add"), "tables");
  assertEquals(commandGroup("vault.agent.create"), "agents");
  assertEquals(AGENT_GROUPS.slice(0, 2), ["core", "agents"]);
  assert(AGENT_GROUPS.includes("comments") && !AGENT_GROUPS.includes("canvas"));
  for (const word of PROTOTYPE_WORDS) assertEquals(commandGroup(word), "core");
});

Deno.test("scopeRuns: no groups runs everything, groups run only their own commands", () => {
  const every: Scope = { readOnly: false, boards: "all" };
  const core: Scope = { ...every, groups: ["core"] };
  const none: Scope = { ...every, groups: [] };
  assert(scopeRuns(every, "board.comment.add"));
  assert(scopeRuns(core, "board.block.add"));
  assert(!scopeRuns(core, "board.comment.add"));
  assert(!scopeRuns(core, "vault.agent.create"));
  assert(!scopeRuns(none, "board.block.add"));
  for (const word of PROTOTYPE_WORDS) {
    assert(!scopeRuns({ ...every, groups: [word] }, "board.block.add"), word);
  }
});

Deno.test("AgentSession: asking for more widens boards and writes, never the groups", () => {
  const session = sessionFor({ readOnly: true, boards: [], groups: ["core"] }, "0123456789abcdef");
  session.widen({ readOnly: false, boards: "all" });
  assertEquals(session.scope, { readOnly: false, boards: "all", groups: ["core"] });
  assertEquals(session.agent, "0123456789abcdef");
  const plain = sessionFor({ readOnly: true, boards: [] });
  plain.widen({ readOnly: false, boards: "all" });
  assertEquals(plain.scope.groups, undefined);
  assertEquals(plain.agent, null);
});

Deno.test("McpGateway: a session started with a key is closed by that key's agent id", async () => {
  const gateway = new McpGateway({
    boards: { list: () => [] },
    connect: () => inProcessPair()[1],
  });
  const request = (id: number) => ({
    id,
    method: "initialize",
    params: { clientInfo: { name: "Same name" } },
  });
  const scope: Scope = { readOnly: false, boards: "all" };
  const keyed = gateway.initialize({ scope, agent: "0123456789abcdef" }, request(1));
  const other = gateway.initialize({ scope }, request(2));
  assert(keyed.session !== undefined && other.session !== undefined);
  const ended = await gateway.closeAgents((agent) => agent.agent === "0123456789abcdef");
  assertEquals(ended, 1);
  assertEquals(gateway.session(keyed.session.id), undefined);
  assertEquals(gateway.session(other.session.id)?.name, "Same name");
  await gateway.closeAll();
});

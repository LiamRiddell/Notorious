/**
 * @module
 * `board_list` through the gateway names the projects an agent reaches with their ids (#3970), so
 * an agent asked to put a board in an existing project can find it, and a key limited to some
 * boards is told of no more than they sit in.
 */
import { assert, assertEquals } from "@std/assert";
import { AgentSession, McpGateway, type ProjectSummary, type Scope } from "../module.ts";
import { templateRegistry } from "./templateStandIns.ts";

const TRIP = "01JB8Q00000000000000000BRD";
const BUDGET = "01JB8Q00000000000000000XYZ";
const NOTES = "01JB8Q00000000000000000NTS";

const PROJECTS: readonly ProjectSummary[] = [
  { id: "1@1", name: "Trips", parent: null, boards: [TRIP] },
  { id: "2@1", name: "Budgets", parent: "1@1", boards: [BUDGET] },
];

/**
 * Whether `value` is a plain object, read without a type assertion.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Calls `board_list` for an agent with `scope`, on a host that answers `projects` when it is given.
 */
async function listFor(
  scope: Scope,
  projects: readonly ProjectSummary[] | null,
): Promise<Record<string, unknown>> {
  // A gateway over a host with three boards, and the projects when the host can list them.
  const gateway = new McpGateway({
    registry: templateRegistry(),
    boards: {
      list: () => [
        { id: TRIP, name: "Trip" },
        { id: BUDGET, name: "Budget" },
        { id: NOTES, name: "Notes" },
      ],
      ...(projects === null ? {} : { projects: () => projects }),
    },
    connect: () => {
      throw new Error("no board is opened");
    },
  });
  // One session with the scope under test.
  const start = { id: 1, method: "initialize", params: { clientInfo: { name: "Research" } } };
  const { session } = gateway.initialize({ scope }, start);
  assert(session instanceof AgentSession);
  gateway.attach(session, () => {});
  // Ask for the list as an agent does, then read the answer without an assertion on its type.
  const response = await gateway.handle(session, {
    kind: "request",
    request: { id: 2, method: "tools/call", params: { name: "board_list", arguments: {} } },
  });
  await gateway.closeAll();
  const result = response !== null && "result" in response ? response.result : undefined;
  const content = isRecord(result) ? result["structuredContent"] : undefined;
  assert(isRecord(content));
  return content;
}

Deno.test("board_list: a key of the whole vault is given every project with its id and boards", async () => {
  const answer = await listFor({ readOnly: false, boards: "all" }, PROJECTS);
  assertEquals(answer["projects"], PROJECTS);
  assertEquals(Array.isArray(answer["boards"]) ? answer["boards"].length : 0, 3);
});

Deno.test("board_list: a key limited to one board is told of its project alone, with that board", async () => {
  const answer = await listFor({ readOnly: false, boards: [BUDGET] }, PROJECTS);
  assertEquals(answer["projects"], [{
    id: "2@1",
    name: "Budgets",
    parent: null,
    boards: [BUDGET],
  }]);
  assertEquals(answer["boards"], [{ id: BUDGET, name: "Budget" }]);
});

Deno.test("board_list: a key with no board reached is told of no project", async () => {
  const answer = await listFor({ readOnly: true, boards: [] }, PROJECTS);
  assertEquals(answer["projects"], []);
});

Deno.test("board_list: a host that cannot list projects answers none, and the boards still come", async () => {
  const answer = await listFor({ readOnly: false, boards: "all" }, null);
  assertEquals(answer["projects"], []);
  assertEquals(Array.isArray(answer["boards"]) ? answer["boards"].length : 0, 3);
});

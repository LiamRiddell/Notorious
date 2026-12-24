/**
 * The agent client of a scenario against endpoints that misbehave (#4159): an answer that is no
 * answer, and an endpoint that is gone, each fail the step with a typed error. What a real
 * endpoint answers is in `world.test.ts`.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { AGENT_KEYS, ScenarioAgent } from "../agent.ts";
import { ScenarioError } from "../gherkin.ts";

/**
 * Runs `body` with an agent let in by an endpoint that answers each tool call with `said`.
 */
async function withAgent(
  said: string,
  body: (agent: ScenarioAgent, stop: () => Promise<void>) => Promise<void>,
): Promise<void> {
  const server = Deno.serve(
    { hostname: "127.0.0.1", port: 0, onListen: () => {} },
    async (request) => {
      const asked = await request.text();
      const first = asked.includes('"initialize"');
      return new Response(first ? '{"result":{}}' : said, { headers: { "mcp-session-id": "one" } });
    },
  );
  try {
    const url = `http://127.0.0.1:${server.addr.port}/`;
    const agent = await ScenarioAgent.connect(url, AGENT_KEYS.writer, "Planner");
    await body(agent, () => server.shutdown());
  } finally {
    await server.shutdown();
  }
}

Deno.test("agent: a reply that is no answer fails the call, and is never read as done", async () => {
  for (const said of ["", "<html>", "null", "[]", '"done"', "{}", '{"id":2}']) {
    await withAgent(said, async (agent) => {
      const error = await assertRejects(() => agent.calls("board_find", {}), ScenarioError);
      assertEquals(error.problem, "scenario.step.failed", said);
    });
  }
});

Deno.test("agent: a refusal is told apart from an answer, and keeps its code", async () => {
  await withAgent('{"error":{"code":-32602,"message":"rate_limited"}}', async (agent) => {
    const answer = await agent.calls("board_find", {});
    assert(answer.refused);
    assert(answer.text.includes("rate_limited"));
  });
  await withAgent('{"result":{"isError":true,"content":[]}}', async (agent) => {
    assert((await agent.calls("board_find", {})).refused);
  });
  await withAgent('{"result":{"content":[]}}', async (agent) => {
    assertEquals((await agent.calls("board_find", {})).refused, false);
  });
});

Deno.test("agent: an endpoint that has closed fails the call at once", async () => {
  await withAgent('{"result":{}}', async (agent, stop) => {
    await stop();
    const error = await assertRejects(() => agent.calls("board_find", {}), ScenarioError);
    assertEquals(error.problem, "scenario.step.failed");
  });
});

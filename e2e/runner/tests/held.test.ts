/**
 * That a `@held:` scenario passes because of the developer switch (#4187): the promised agent
 * scenario, run on a core without it, fails where it looks at the board, and the agent is told the
 * tool is held back.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { present } from "#test-kit";
import { allSteps } from "../../steps/all.ts";
import { ScenarioError } from "../gherkin.ts";
import { loadScenarios } from "../load.ts";
import { registerScenarios, type StepContext } from "../register.ts";
import { World } from "../world.ts";

const PATH = "e2e/scenarios/agents/an-agent-moves-blocks-apart.feature";

Deno.test("held: the scenario of a held feature fails on a core without the switch", async () => {
  const steps = allSteps();
  const scenarios = (await loadScenarios(steps.takenBy)).filter(({ path }) => path === PATH);
  const tests: ((context: StepContext) => Promise<void>)[] = [];
  const asked: boolean[] = [];
  const told: string[] = [];
  // The run is the scenario's own but for the switch, which its tag turned on.
  registerScenarios(scenarios, steps, {
    start: (run) => {
      asked.push(run.opensHeld);
      return World.start({ ...run, opensHeld: false });
    },
    // Asked while the failed world is still open: the tool is what was missing.
    failed: async (world) => {
      const answer = await world.agentCalls("board.block.separate", { ids: ["one", "two"] });
      assert(answer.refused);
      told.push(answer.text);
      return null;
    },
    close: (world) => world.close(),
  }, (_name, run) => tests.push(run));
  assertEquals(tests.length, 1);
  const context: StepContext = {
    step: (_name, run) => run().then(() => true, () => false),
  };
  const error = await assertRejects(() => present(tests[0])(context), ScenarioError);
  assertEquals(error.problem, "scenario.step.failed");
  assert(error.message.includes("Then the board has no overlapping blocks"), error.message);
  assertEquals(asked, [true]);
  assert(present(told[0]).includes("feature.unreleased"), told[0]);
});

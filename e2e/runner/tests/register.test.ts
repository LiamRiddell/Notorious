/**
 * How scenarios become tests (#4159): one test each, steps in order, an undefined step failing
 * before a world starts, a failing step named in the feature file's words, and the world closed
 * whatever happened.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { present } from "#test-kit";
import { parseFeature, ScenarioError } from "../gherkin.ts";
import { registerScenarios, type StepContext } from "../register.ts";
import { StepTable } from "../steps.ts";

/**
 * A world that only remembers what was said to it.
 */
interface Log {
  readonly said: string[];
}

const FEATURE = `Feature: Tea
  Scenario: Brewing
    Given a pot "green"
    When the water boils
    Then the tea is poured
`;

/**
 * The tests `text` registers over `steps`, with counts of the worlds started and closed and the
 * names of the steps reported.
 */
function registered(text: string, steps: StepTable<Log>, closeFails = false) {
  const tests: { name: string; run: (context: StepContext) => Promise<void> }[] = [];
  const seen = { started: 0, closed: 0, reported: new Array<string>(), log: new Array<string>() };
  registerScenarios(parseFeature(text, "e2e/scenarios/tea/tea.feature", steps.takenBy), steps, {
    start: () => {
      seen.started++;
      return Promise.resolve({ said: seen.log });
    },
    close: () => {
      seen.closed++;
      return closeFails ? Promise.reject(new Error("close failed")) : Promise.resolve();
    },
  }, (name, run) => tests.push({ name, run }));
  const context: StepContext = {
    step: async (name, run) => {
      seen.reported.push(name);
      // As `Deno.test` does: a failing step is reported, and the test goes on to say so itself.
      return await run().then(() => true, () => false);
    },
  };
  return { tests, seen, context };
}

/**
 * The three sentences of the feature above, the last failing when `broken`.
 */
function teaSteps(broken = false): StepTable<Log> {
  const steps = new StepTable<Log>();
  steps.defineStep("a pot {string}", (world, args) => {
    world.said.push(`pot ${args[0]}`);
    return Promise.resolve();
  });
  steps.defineStep("the water boils", (world) => {
    world.said.push("boils");
    return Promise.resolve();
  });
  steps.defineStep("the tea is poured", (world) => {
    world.said.push("poured");
    return broken ? Promise.reject(new Error("the pot is empty")) : Promise.resolve();
  });
  return steps;
}

Deno.test("register: a scenario is one test, its steps run in order in one world", async () => {
  const { tests, seen, context } = registered(FEATURE, teaSteps());
  assertEquals(tests.map((test) => test.name), ["Tea: Brewing"]);
  await present(tests[0]).run(context);
  assertEquals(seen.log, ["pot green", "boils", "poured"]);
  assertEquals(seen.reported, [
    'Given a pot "green"',
    "When the water boils",
    "Then the tea is poured",
  ]);
  assertEquals([seen.started, seen.closed], [1, 1]);
});

Deno.test("register: an undefined step fails the scenario before a world starts", async () => {
  const steps = new StepTable<Log>();
  steps.defineStep("a pot {string}", () => Promise.resolve());
  const { tests, seen, context } = registered(FEATURE, steps);
  const error = await assertRejects(() => present(tests[0]).run(context), ScenarioError);
  assertEquals(error.problem, "scenario.step.undefined");
  assert(error.message.includes("e2e/scenarios/tea/tea.feature:4 When the water boils"));
  assertEquals([seen.started, seen.closed, seen.reported.length], [0, 0, 0]);
});

Deno.test("register: a step is given the table or the quoted text it says it takes", async () => {
  const steps = teaSteps();
  const given: unknown[] = [];
  steps.defineStep("these cups", (_world, _args, step) => {
    given.push(step.table);
    return Promise.resolve();
  }, "table");
  steps.defineStep("the label says", (_world, _args, step) => {
    given.push(step.quoted);
    return Promise.resolve();
  }, "quoted text");
  const cups = "    And these cups\n      | red |\n      | blue |\n";
  const label = '    And the label says\n      """\n      Hot\n      """\n';
  const { tests, context } = registered(FEATURE + cups + label, steps);
  await present(tests[0]).run(context);
  assertEquals(given, [[["red"], ["blue"]], "Hot"]);
});

Deno.test("register: an ambiguous step fails the scenario before a world starts", async () => {
  const steps = teaSteps();
  steps.defineStep("the {word} boils", () => Promise.resolve());
  const { tests, seen, context } = registered(FEATURE, steps);
  const error = await assertRejects(() => present(tests[0]).run(context), ScenarioError);
  assertEquals(error.problem, "scenario.step.ambiguous");
  assertEquals(seen.started, 0);
});

Deno.test("register: a failing step is named in the feature's words, and the world is closed", async () => {
  const { tests, seen, context } = registered(FEATURE, teaSteps(true));
  const error = await assertRejects(() => present(tests[0]).run(context), ScenarioError);
  assertEquals(error.problem, "scenario.step.failed");
  assertEquals(
    error.message,
    "e2e/scenarios/tea/tea.feature:5 Then the tea is poured (the scenario at line 2)",
  );
  assert(error.cause instanceof Error && error.cause.message === "the pot is empty");
  assertEquals([seen.started, seen.closed], [1, 1]);
});

Deno.test("register: no step runs after the one that failed", async () => {
  const text = FEATURE + "    And the cup is warm\n";
  const steps = teaSteps(true);
  steps.defineStep("the cup is warm", (world) => {
    world.said.push("warm");
    return Promise.resolve();
  });
  const { tests, seen, context } = registered(text, steps);
  await assertRejects(() => present(tests[0]).run(context), ScenarioError);
  assertEquals(seen.log, ["pot green", "boils", "poured"]);
});

Deno.test("register: a world that does not close fails the scenario", async () => {
  const { tests, context } = registered(FEATURE, teaSteps(), true);
  await assertRejects(() => present(tests[0]).run(context), Error, "close failed");
});

Deno.test("register: a world that does not start fails the scenario, with nothing to close", async () => {
  const tests: ((context: StepContext) => Promise<void>)[] = [];
  let closed = 0;
  registerScenarios(parseFeature(FEATURE, "tea.feature", () => null), teaSteps(), {
    start: () => Promise.reject(new Error("no core")),
    close: () => {
      closed++;
      return Promise.resolve();
    },
  }, (_name, run) => tests.push(run));
  await assertRejects(
    () => present(tests[0])({ step: () => Promise.resolve(true) }),
    Error,
    "no core",
  );
  assertEquals(closed, 0);
});

Deno.test("register: a scenario for both themes is two tests, each in a world of its theme", async () => {
  const text = FEATURE.replace("  Scenario:", "  @window @both-themes\n  Scenario:");
  const themes: string[] = [];
  const tests: { name: string; run: (context: StepContext) => Promise<void> }[] = [];
  registerScenarios(parseFeature(text, "e2e/scenarios/tea/tea.feature", () => null), teaSteps(), {
    start: (run) => {
      themes.push(`${run.kind} ${run.theme}`);
      return Promise.resolve({ said: new Array<string>() });
    },
    close: () => Promise.resolve(),
  }, (name, run) => tests.push({ name, run }));
  assertEquals(tests.length, 2);
  assert(present(tests[0]).name.endsWith(" (light)") && present(tests[1]).name.endsWith(" (dark)"));
  const context: StepContext = {
    step: async (_name, run) => await run().then(() => true, () => false),
  };
  for (const test of tests) await test.run(context);
  assertEquals(themes, ["window light", "window dark"]);
});

Deno.test("register: what shows why a step failed is kept before the world closes", async () => {
  const order: string[] = [];
  const tests: { name: string; run: (context: StepContext) => Promise<void> }[] = [];
  registerScenarios(
    parseFeature(FEATURE, "e2e/scenarios/tea/tea.feature", () => null),
    teaSteps(true),
    {
      start: () => Promise.resolve({ said: new Array<string>() }),
      failed: (_world, run, said) => {
        order.push(`failed ${run.name} at ${said}`);
        return Promise.resolve("kept/here");
      },
      close: () => {
        order.push("closed");
        return Promise.resolve();
      },
    },
    (name, run) => tests.push({ name, run }),
  );
  const context: StepContext = {
    step: async (_name, run) => await run().then(() => true, () => false),
  };
  // The failure names where it is kept, and the keeping came before the close.
  const error = await assertRejects(() => present(tests[0]).run(context), ScenarioError);
  assert(error.message.endsWith("(the scenario at line 2). What shows why is in kept/here"));
  assertEquals(order.length, 2);
  assert(present(order[0]).startsWith("failed ") && present(order[0]).includes("tea.feature:"));
  assertEquals(order[1], "closed");
});

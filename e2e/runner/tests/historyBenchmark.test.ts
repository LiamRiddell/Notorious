/**
 * What a scenario reads of a run of the history benchmark (#4291): the agent's count and time
 * from the result line, and a named failure whenever the run did not give them.
 */
import { assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { ScenarioError } from "../gherkin.ts";
import { HistoryBenchmark, measuredIn } from "../historyBenchmark.ts";

/**
 * Checks that reading `printed` fails the step, saying `words`.
 */
function assertUnread(printed: string, words: string): void {
  const refused = assertThrows(() => measuredIn(printed), ScenarioError);
  assertEquals(refused.problem, "scenario.step.failed");
  assertStringIncludes(refused.message, words);
}

Deno.test("history benchmark: the agent's writes are read from the result line", () => {
  const line = '{"os":"linux","blocks":200,"agentWrites":3,"agentP95Ms":1.5}';
  assertEquals(measuredIn(line), { agentWrites: 3, agentP95Ms: 1.5 });
  // The table comes first and a warning may follow, and the last result counts.
  const earlier = line.replace("3", "9");
  assertEquals(measuredIn(`blocks  200\n${earlier}\n${line}\nwarning: slow\n`).agentWrites, 3);
});

Deno.test("history benchmark: no writes is read as none, for the step to refuse", () => {
  assertEquals(measuredIn('{"agentWrites":0,"agentP95Ms":0}').agentWrites, 0);
});

Deno.test("history benchmark: a run that gave no count or time fails, naming what is missing", () => {
  assertUnread("", "printed no result");
  assertUnread("blocks 200\n", "printed no result");
  assertUnread('{"agentWrites":', "is not JSON");
  // A time that was never measured is NaN, which JSON writes as null.
  assertUnread('{"agentWrites":0,"agentP95Ms":null}', "agentP95Ms");
  assertUnread('{"agentP95Ms":1}', "agentWrites");
  assertUnread('{"agentWrites":-1,"agentP95Ms":1}', "agentWrites");
  assertUnread('{"agentWrites":"3","agentP95Ms":1}', "agentWrites");
  assertUnread('{"__proto__":{"agentWrites":3,"agentP95Ms":1}}', "agentWrites");
});

Deno.test("history benchmark: asking about a run before there was one fails the step", () => {
  const refused = assertThrows(() => new HistoryBenchmark().last, ScenarioError);
  assertEquals(refused.problem, "scenario.step.failed");
  assertStringIncludes(refused.message, "not run yet");
});

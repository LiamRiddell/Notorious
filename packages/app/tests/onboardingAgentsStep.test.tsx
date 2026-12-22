import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  answerAgentsStep,
  type OnboardingActions,
  SET_UP_AGENTS,
  SKIP_AGENTS,
  stepActions,
} from "../src/onboarding.tsx";

/**
 * Actions that note each call, so a test reads what a press did.
 */
function noting(): { readonly actions: OnboardingActions; readonly calls: string[] } {
  const calls: string[] = [];
  const actions: OnboardingActions = {
    createVault: () => Promise.resolve(),
    openVault: () => Promise.resolve(),
    createProject: () => Promise.resolve(null),
    move: () => {},
    finish: (board) => void calls.push(`finish ${String(board)}`),
    setUpAgents: (board) => void calls.push(`setUpAgents ${String(board)}`),
  };
  return { actions, calls };
}

Deno.test("agents step: Set up in Settings sets agents up and never only finishes", () => {
  const { actions, calls } = noting();
  answerAgentsStep(SET_UP_AGENTS, "2@1", actions);
  assertEquals(calls, ["setUpAgents 2@1"]);
});

Deno.test("agents step: Skip for now finishes and never opens Settings", () => {
  const { actions, calls } = noting();
  answerAgentsStep(SKIP_AGENTS, null, actions);
  assertEquals(calls, ["finish null"]);
});

Deno.test("agents step: a value that is neither, or a label, does nothing", () => {
  const { actions, calls } = noting();
  for (const value of ["", "Set up in Settings", "Skip for now", "__proto__", "finish"]) {
    answerAgentsStep(value, "2@1", actions);
  }
  assertEquals(calls, []);
});

Deno.test("agents step: the two buttons report different values, not their words", () => {
  const drawn = stepActions(
    { label: "Set up in Settings", value: SET_UP_AGENTS },
    { label: "Skip for now", value: SKIP_AGENTS },
  );
  assert(typeof drawn.primary !== "string" && typeof drawn.secondary !== "string");
  assertNotEquals(SET_UP_AGENTS, SKIP_AGENTS);
  const values = [drawn.primary, drawn.secondary].map((action) =>
    typeof action === "string" ? action : action?.value
  );
  assertEquals(new Set(values), new Set([SET_UP_AGENTS, SKIP_AGENTS]));
});

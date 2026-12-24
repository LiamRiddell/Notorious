/**
 * @module
 * What the app says an agent can do with a board's history (#3999), held to what a new agent is
 * offered. An agent added with the defaults works in Code Mode, whose scripts refuse
 * `vault.board.restore` and which offers no tool for it (ADR-0515), so a line in the app that sends
 * a person to "an agent" sends most of them to one that can't. The day that changes, the words may.
 * What the plan says of it is held by `historyAgentPlan.test.ts`, which stays with the plan.
 */
import { assertEquals } from "@std/assert";
import { CODE_MODE_VAULT_WRITES } from "@notorious/mcp-gateway";
import { DEFAULT_MCP_MODE } from "@notorious/protocol";
import { CORE_MESSAGES } from "../../packages/app/src/messages/core.ts";
import { LABS_MESSAGES } from "../../packages/app/src/messages/lazy/labs.ts";
import { HISTORY_WORDS } from "../../packages/plugin-history/words.ts";

/**
 * Whether an agent added with the defaults can restore a board to an earlier version.
 */
const NEW_AGENT_CAN = DEFAULT_MCP_MODE === "tools" ||
  CODE_MODE_VAULT_WRITES.includes("vault.board.restore");

/**
 * Every line the app says about a board's history, by its id.
 */
const LINES: readonly (readonly [string, string])[] = [
  ...Object.entries({ ...CORE_MESSAGES, ...LABS_MESSAGES })
    .filter(([id]) => /^(settings\.labs\.history|boardMenu\.board\.history)/.test(id)),
  ...Object.entries(HISTORY_WORDS.english),
];

Deno.test("history words: the app names an agent only when one added with the defaults can restore", () => {
  assertEquals(LINES.length > 10, true, "the switch, the menu row and the panel are read");
  const naming = LINES.filter(([, words]) => /\bagents?\b/i.test(words));
  assertEquals(NEW_AGENT_CAN ? [] : naming, []);
});

/**
 * @module
 * A request for more access follows the vault it was asked about (#843): the person is asked only
 * about the vault on screen, an answer to a request whose vault was left refuses the agent, and
 * no scope is ever made in a vault the person was not looking at. Agents connect by their keys
 * (ADR-0361), so only the wider-scope request waits for the person. Boundary: no vault on screen
 * when the answer comes. Hostile: vault ids named like prototype members.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Scope } from "@notorious/mcp-gateway";
import { AgentApprovals, type ApprovalAnswer, type ApprovalHost } from "../src/agentApprovals.ts";

const WORK = "01JB8Q00000000000000000WRK";
const PRIVATE = "01JB8Q00000000000000000PRV";

const ALLOW_VAULT: ApprovalAnswer = {
  allow: true,
  reach: "vault",
  board: null,
  project: null,
  remember: false,
};

/**
 * A host whose vault on screen the test changes, and the vault each scope was asked for.
 */
function switchingHost(first: string | null = WORK) {
  const state = { shown: first };
  const scopes: string[] = [];
  let next = 0;
  // Like the core, a scope is made only in the vault still on screen, and noted either way.
  const value: ApprovalHost = {
    vault: () => state.shown,
    scope: (reach, _target, vault): Scope | null => {
      scopes.push(vault);
      return vault === state.shown ? { readOnly: reach === "read", boards: "all", vault } : null;
    },
    changed: () => {},
    newId: () => `request-${next++}`,
  };
  return { value, state, scopes };
}

/**
 * Lets held promises run up to where they wait.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * What a read-only agent of `vault` has.
 */
const reader = (vault: string): Scope => ({ readOnly: true, boards: "all", vault });

Deno.test("approvals: asking for more is answered in the agent's own vault only", async () => {
  const { value, state, scopes } = switchingHost();
  const approvals = new AgentApprovals(value);
  const asking = approvals.widen({ name: "Scout", scope: reader(WORK) }, null);
  await settle();
  state.shown = PRIVATE;
  await assertRejects(() => approvals.answer("request-0", ALLOW_VAULT), Error, "no longer open");
  assertEquals(await asking, null);
  assertEquals(approvals.list(), []);
  assertEquals(scopes, [], "no scope was made in the vault on screen");
});

Deno.test("approvals: an answer in the vault still on screen gives the wider scope there", async () => {
  const { value, scopes } = switchingHost();
  const approvals = new AgentApprovals(value);
  const asking = approvals.widen({ name: "Scout", scope: reader(WORK) }, "to tidy the board");
  await settle();
  await approvals.answer("request-0", ALLOW_VAULT);
  assertEquals(await asking, { readOnly: false, boards: "all", vault: WORK });
  assertEquals(scopes, [WORK]);
});

Deno.test("approvals: an agent of another vault is never asked about the vault on screen", async () => {
  const { value } = switchingHost(PRIVATE);
  const approvals = new AgentApprovals(value);
  assertEquals(await approvals.widen({ name: "Scout", scope: reader(WORK) }, null), null);
  assertEquals(approvals.list(), [], "nobody is asked");
});

Deno.test("approvals: boundary: no vault on screen when the answer comes refuses the agent", async () => {
  const { value, state, scopes } = switchingHost();
  const approvals = new AgentApprovals(value);
  const asking = approvals.widen({ name: "Scout", scope: reader(WORK) }, null);
  await settle();
  state.shown = null;
  await assertRejects(() => approvals.answer("request-0", ALLOW_VAULT), Error, "no longer open");
  assertEquals(await asking, null);
  assertEquals(scopes, []);
});

Deno.test("approvals: hostile: vault ids named like prototype members stay apart", async () => {
  await expectPrototypeUntouched(async () => {
    for (const word of PROTOTYPE_WORDS) {
      const { value, state, scopes } = switchingHost(word);
      const approvals = new AgentApprovals(value);
      const asking = approvals.widen({ name: "Scout", scope: reader(word) }, null);
      await settle();
      state.shown = `${word}2`;
      await assertRejects(() => approvals.answer("request-0", ALLOW_VAULT));
      assertEquals(await asking, null, word);
      assertEquals(scopes, [], word);
    }
  });
});

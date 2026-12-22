/**
 * Asking the person when a connected agent wants to reach more (ADR-0039): held until answered,
 * the answer replacing its scope for the session and remembered nowhere, refused when there is
 * nothing more to give or the agent works in another vault; and the approvals an earlier version
 * kept, read defensively for the migration (ADR-0361).
 */
import { assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { Scope } from "@notorious/mcp-gateway";
import {
  AgentApprovals,
  type AgentGrant,
  type ApprovalAnswer,
  type ApprovalHost,
  type ApprovalRequest,
  grantKey,
  grantsKey,
  type Reach,
  reachOf,
  readGrants,
  widerReaches,
} from "../src/agentApprovals.ts";

const BOARD = "01JB8Q00000000000000000BRD";

/**
 * A host with one vault holding one project ("1@1") with one board, its grants in memory.
 */
function host(vault: string | null = "01JB8Q00000000000000000VLT") {
  const shown: (readonly ApprovalRequest[])[] = [];
  let next = 0;
  const scopes: Record<Reach, (target: string | null) => Scope | null> = {
    board: (target) => target === BOARD ? { readOnly: false, boards: [BOARD] } : null,
    project: (target) => target === "1@1" ? { readOnly: false, boards: [BOARD] } : null,
    vault: () => ({ readOnly: false, boards: "all" }),
    read: () => ({ readOnly: true, boards: "all" }),
  };
  const value: ApprovalHost = {
    vault: () => vault,
    scope: (reach, target) => scopes[reach](target),

    changed: (requests) => void shown.push(requests),
    newId: () => `request-${next++}`,
  };
  return { value, shown };
}

const ALLOW_PROJECT: ApprovalAnswer = {
  allow: true,
  reach: "project",
  board: null,
  project: "1@1",
  remember: true,
};

/**
 * Lets the held check reach the point where it waits.
 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

Deno.test("readGrants: malformed or hostile stored grants are dropped", () => {
  assertEquals(readGrants(undefined), {});
  assertEquals(readGrants("not json"), {});
  assertEquals(readGrants("[]"), {});
  assertEquals(readGrants("x".repeat(70_000)), {});
  const grants = readGrants(JSON.stringify({
    good: { reach: "vault", target: null, grantedAt: "2026-10-06" },
    bad: { reach: "everything", target: null, grantedAt: "2026-10-06" },
    worse: { reach: "board", target: 7, grantedAt: "2026-10-06" },
    __proto__: { reach: "vault", target: null, grantedAt: "2026-10-06" },
  }));
  assertEquals(Object.keys(grants), ["good"]);
  assertEquals(Object.getPrototypeOf(grants), null);
});

Deno.test("readGrants: a grant past its limits, or with a field it never has, is dropped", () => {
  const good: AgentGrant = { reach: "board", target: BOARD, grantedAt: "2026-10-07T01:00:00.000Z" };
  const grants = readGrants(JSON.stringify({
    good,
    "long target": { ...good, target: "x".repeat(65) },
    "long time": { ...good, grantedAt: "x".repeat(65) },
    "numbered time": { ...good, grantedAt: 7 },
    "extra": { ...good, scope: "everything" },
    "no target": { reach: "vault", grantedAt: good.grantedAt },
    "listed": [good],
  }));
  assertEquals(Object.keys(grants), ["good"]);
  assertEquals(grants["good"], good);
});

Deno.test("readGrants: hostile: agents named after prototype members stay plain data", async () => {
  await expectPrototypeUntouched(() => {
    const grant = { reach: "read", target: null, grantedAt: "2026-10-07" };
    const stored = `{${PROTOTYPE_WORDS.map((word) => `"${word}": ${JSON.stringify(grant)}`)}}`;
    const grants = readGrants(stored);
    // Each name is kept as its own field of an object with no prototype, never a member.
    assertEquals(Object.getPrototypeOf(grants), null);
    assertEquals(Object.keys(grants).sort(), [...new Set(PROTOTYPE_WORDS)].sort());
    for (const word of PROTOTYPE_WORDS) assertEquals(Object.hasOwn(grants, word), true, word);
  });
});

Deno.test("grantsKey and grantKey: setting-safe keys, folded names", () => {
  assertEquals(grantsKey("01JB8Q00000000000000000VLT"), "agentGrants.v01jb8q00000000000000000vlt");
  assertEquals(grantsKey("../x"), "agentGrants.vx");
  assertEquals(grantKey("  Research   Agent "), "research agent");
});

Deno.test("approvals: a connected agent asks for more, sees what it has, and gets what is allowed", async () => {
  const { value } = host();
  const approvals = new AgentApprovals(value);
  const asking = approvals.widen(
    { name: "Research agent", scope: { readOnly: false, boards: [BOARD] } },
    "To file notes in every project",
  );
  await settle();
  assertEquals(approvals.list(), [{
    id: "request-0",
    name: "Research agent",
    status: "waiting",
    wider: { has: "board", reason: "To file notes in every project" },
  }]);
  // The same reach it has, or less, is not an answer to a request for more.
  await assertRejects(
    () => approvals.answer("request-0", { ...ALLOW_PROJECT, reach: "read", project: null }),
    Error,
    "more than",
  );
  await approvals.answer("request-0", { ...ALLOW_PROJECT, reach: "vault", project: null });
  assertEquals(await asking, { readOnly: false, boards: "all" });
  // Nothing is remembered: the next connection has what the agent's key gives (ADR-0361).
});

Deno.test("approvals: asking for more is refused at once with nothing more to give or no vault", async () => {
  const everything = { readOnly: false, boards: "all" as const };
  const { value } = host();
  const approvals = new AgentApprovals(value);
  assertEquals(await approvals.widen({ name: "Research agent", scope: everything }, null), null);
  assertEquals(approvals.list(), [], "the person is never asked");
  const closed = new AgentApprovals(host(null).value);
  assertEquals(
    await closed.widen({ name: "Research agent", scope: { readOnly: true, boards: "all" } }, null),
    null,
  );
});

Deno.test("approvals: an agent from another vault is never asked about the vault on screen", async () => {
  const { value } = host();
  const approvals = new AgentApprovals(value);
  const elsewhere = { readOnly: true, boards: "all" as const, vault: "01JB8Q00000000000000000OTH" };
  assertEquals(await approvals.widen({ name: "Research agent", scope: elsewhere }, null), null);
  assertEquals(approvals.list(), [], "the person is never asked");
  // Hostile vault ids are just other vaults: refused the same way.
  for (const word of PROTOTYPE_WORDS) {
    const scope = { readOnly: true, boards: "all" as const, vault: word };
    assertEquals(await approvals.widen({ name: "Research agent", scope }, null), null);
  }
  assertEquals(approvals.list(), []);
  // An agent bound to the vault on screen is asked as before.
  const here = { readOnly: true, boards: "all" as const, vault: "01JB8Q00000000000000000VLT" };
  const asking = approvals.widen({ name: "Research agent", scope: here }, null);
  await settle();
  assertEquals(approvals.list().length, 1);
  approvals.refuseAll();
  assertEquals(await asking, null);
});

Deno.test("approvals: a refused or unanswered request for more leaves the agent as it was", async () => {
  const { value } = host();
  const approvals = new AgentApprovals(value, 20);
  const refused = approvals.widen({ name: "A", scope: { readOnly: true, boards: "all" } }, null);
  await settle();
  await approvals.answer("request-0", { ...ALLOW_PROJECT, allow: false });
  assertEquals(await refused, null);
  const ignored = approvals.widen({ name: "B", scope: { readOnly: true, boards: "all" } }, null);
  assertEquals(await ignored, null, "nobody answered within the time");
  assertEquals(approvals.list()[0]?.status, "expired");
  approvals.refuseAll();
});

Deno.test("reachOf and widerReaches: what a scope reaches, and what reaches further", () => {
  assertEquals(reachOf({ readOnly: true, boards: [BOARD] }), "read");
  assertEquals(reachOf({ readOnly: false, boards: "all" }), "vault");
  assertEquals(reachOf({ readOnly: false, boards: [BOARD] }), "board");
  assertEquals(
    reachOf({ readOnly: false, boards: [BOARD, "01JB8Q00000000000000000OTH"] }),
    "project",
  );
  assertEquals(reachOf({ readOnly: false, boards: [] }), "project");
  assertEquals(widerReaches("read"), ["board", "project", "vault"]);
  assertEquals(widerReaches("board"), ["project", "vault"]);
  assertEquals(widerReaches("project"), ["vault"]);
  assertEquals(widerReaches("vault"), []);
});

/**
 * @module
 * Quitting while an agent waits for the person closes the core (#844). Agents connect by their
 * keys (ADR-0361), so what waits is an agent asking for more (`access_request`). The core refuses
 * every agent waiting for the person (`AppCore.refuseAgents`) before the agent endpoint closes,
 * and the endpoint's close never waits on the person, so `CoreService` reaches `core.close()`.
 * Hostile: agents named like prototype members, as many as may wait at once.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import {
  assertFasterThan,
  expectPrototypeUntouched,
  PROTOTYPE_WORDS,
  removeWithRetry,
} from "#test-kit";
import { AGENT_KEY_MADE } from "@notorious/protocol";
import { read } from "@notorious/validation";
import { MemoryAppState, newId } from "@notorious/vault";
import { MAX_WAITING } from "../src/agentApprovals.ts";
import { AppCore } from "../src/appCore.ts";
import { startAgentEndpoint } from "../src/agents.ts";

/**
 * Posts one JSON-RPC request with `key`, and the session when given, answering the status and
 * the text, or -1 when the connection was dropped.
 */
async function post(
  url: string,
  key: string,
  session: string | null,
  body: unknown,
): Promise<{ status: number; text: string; session: string | null }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    authorization: `Bearer ${key}`,
    ...(session === null ? {} : { "mcp-session-id": session }),
  };
  try {
    const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    const started = response.headers.get("mcp-session-id");
    return { status: response.status, text: await response.text(), session: started };
  } catch {
    return { status: -1, text: "", session: null };
  }
}

/**
 * Adds a read-only agent named `name` in the vault on screen, connects it, and starts its request
 * for more access, which waits for the person. Answers the reply, which comes once it is answered.
 */
async function askForMore(
  core: AppCore,
  url: string,
  name: string,
): Promise<{ readonly reply: Promise<{ status: number; text: string }> }> {
  const made = await core.runCommand("vault.agent.create", {
    name,
    permissions: { reach: "vault", write: false },
  });
  const { key } = read(AGENT_KEY_MADE, made);
  const initialize = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name } };
  const started = await post(url, key, null, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: initialize,
  });
  assertEquals(started.status, 200, started.text);
  const call = { name: "access_request", arguments: { reason: "to write" } };
  // The reply is handed back unawaited: it comes only once the person answers.
  return {
    reply: post(url, key, started.session, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: call,
    }),
  };
}

/**
 * Waits until `count` requests wait for the person.
 */
async function waiting(core: AppCore, count: number): Promise<void> {
  for (let tries = 0; tries < 300; tries++) {
    const { approvals } = await core.snapshot();
    if (approvals.filter((request) => request.status === "waiting").length >= count) return;
    await new Promise((done) => setTimeout(done, 10));
  }
  throw new Error(`fewer than ${count} requests wait for the person`);
}

/**
 * Runs `body` with a core that has a vault open and its agent endpoint, closing both after.
 */
async function withCore(
  body: (core: AppCore, endpoint: ReturnType<typeof startAgentEndpoint>) => Promise<void>,
): Promise<void> {
  const root = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-quit-" }));
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: join(root, "Documents") },
    () => newId(),
  );
  await core.runCommand("app.vault.create", { name: "Research", location: root });
  const endpoint = startAgentEndpoint({
    connect: (board, vault) => core.connectAgent(board, vault),
    boards: { list: (vault) => core.agentBoards(vault) },
    access: core.agentAccess,
    requestAccess: core.agentWiden,
    port: 0,
  });
  try {
    await body(core, endpoint);
  } finally {
    core.refuseAgents();
    await endpoint.close();
    await core.close();
    await removeWithRetry(root);
  }
}

Deno.test("quit: an agent waiting for the person does not hold the agent endpoint's close", async () => {
  await withCore(async (core, endpoint) => {
    const held = askForMore(core, endpoint.url, "Scout");
    await waiting(core, 1);
    // The order the core service quits in: the agents refused, the endpoint, then the core.
    const started = performance.now();
    core.refuseAgents();
    await endpoint.close();
    const took = performance.now() - started;
    assertFasterThan(took, 3_000, `the endpoint took ${took} ms to close`);
    const answered = await (await held).reply;
    assert(answered.status === -1 || answered.text.includes("not_allowed"), answered.text);
  });
});

Deno.test("quit: refusing the agents waiting answers each and leaves nothing waiting", async () => {
  await withCore(async (core, endpoint) => {
    const held = askForMore(core, endpoint.url, "Scout");
    await waiting(core, 1);
    core.refuseAgents();
    const answered = await (await held).reply;
    assertEquals(answered.status, 200);
    assert(answered.text.includes("not_allowed"), answered.text);
    assertEquals((await core.snapshot()).approvals, []);
    // With nothing waiting, refusing again changes nothing.
    core.refuseAgents();
    assertEquals((await core.snapshot()).approvals, []);
  });
});

Deno.test("quit: hostile: as many agents as may wait, named like prototype members, are all refused", async () => {
  await expectPrototypeUntouched(async () => {
    await withCore(async (core, endpoint) => {
      const names = PROTOTYPE_WORDS.filter((word) => word.trim() !== "").slice(0, MAX_WAITING);
      const held: Promise<{ status: number; text: string }>[] = [];
      for (const name of names) held.push((await askForMore(core, endpoint.url, name)).reply);
      await waiting(core, names.length);
      core.refuseAgents();
      const answered = await Promise.all(held);
      assertEquals(
        answered.map((each) => each.text.includes("not_allowed")),
        names.map(() => true),
      );
    });
  });
});

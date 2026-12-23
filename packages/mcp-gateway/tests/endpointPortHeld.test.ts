/**
 * @module
 * An endpoint whose port is held by another program fails at once and leaves nothing running
 * (#4015, ADR-0684): trying the next port then leaves no sweeping timer and no listener behind
 * for each port passed over, and the next port opens and serves. Hostile: many ports held in a
 * row, and the same gateway reused over every attempt.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { inProcessPair, type Transport } from "@notorious/protocol";
import { type Access, McpGateway, serveMcp } from "../module.ts";

const ALLOWED: Access = { name: "Scout", scope: { readOnly: true, boards: "all" } };

/**
 * A board connection that never answers: these tests reach no board.
 */
function connect(): Transport {
  const [, client] = inProcessPair();
  return client;
}

/**
 * A gateway that lets everyone in, over no board.
 */
function gateway(): McpGateway {
  return new McpGateway({ connect, boards: { list: () => [] } });
}

/**
 * The port a listener on this computer holds.
 */
function portHeld(listener: Deno.Listener): number {
  const { addr } = listener;
  assert(addr.transport === "tcp", "a listener on a port");
  return addr.port;
}

/**
 * Listens on `count` free ports of this computer and answers them with a way to let them go.
 */
function hold(count: number): { readonly ports: number[]; readonly release: () => void } {
  const listeners = Array.from(
    { length: count },
    () => Deno.listen({ hostname: "127.0.0.1", port: 0 }),
  );
  return {
    ports: listeners.map(portHeld),
    release: () => listeners.forEach((listener) => listener.close()),
  };
}

/**
 * Runs `body` and answers how many intervals it started and did not clear, by watching the
 * global `setInterval` and `clearInterval` for its length.
 */
function intervalsLeft(body: () => void): number {
  const started = globalThis.setInterval;
  const cleared = globalThis.clearInterval;
  const open = new Set<ReturnType<typeof setInterval>>();
  // A proxy keeps every signature the two have, whichever of the platform's types are loaded.
  globalThis.setInterval = new Proxy(started, {
    apply(start, self, given) {
      const id: ReturnType<typeof setInterval> = Reflect.apply(start, self, given);
      open.add(id);
      return id;
    },
  });
  globalThis.clearInterval = new Proxy(cleared, {
    apply(clear, self, given) {
      for (const each of open) if (each === given[0]) open.delete(each);
      Reflect.apply(clear, self, given);
    },
  });
  try {
    body();
  } finally {
    globalThis.setInterval = started;
    globalThis.clearInterval = cleared;
  }
  const left = open.size;
  for (const id of open) cleared(id);
  return left;
}

/**
 * Tries each of `ports` with `shared` and expects every one to be refused as in use.
 */
function triedAndRefused(shared: McpGateway, ports: readonly number[]): void {
  for (const port of ports) {
    assertThrows(
      () => serveMcp({ gateway: shared, access: () => ALLOWED, port }),
      Deno.errors.AddrInUse,
    );
  }
}

Deno.test("endpoint: a port held by another program is refused as in use, with no timer left", () => {
  const held = hold(1);
  try {
    const left = intervalsLeft(() => triedAndRefused(gateway(), held.ports));
    assertEquals(left, 0, "the sweeping of the endpoint that never served is stopped");
  } finally {
    held.release();
  }
});

/**
 * Opens an endpoint on any free port with `shared` and checks it answers, asking for a key.
 */
async function opensAndAnswers(shared: McpGateway, held: readonly number[]): Promise<void> {
  const open = serveMcp({
    gateway: shared,
    access: () => ({ refused: "missing_key", message: "send a key" }),
    port: 0,
  });
  try {
    assert(!held.includes(open.port), "it opened on a port nobody held");
    assertEquals(open.url, `http://127.0.0.1:${open.port}/mcp`);
    // A client opening a session with no key is answered 401, which shows the server is serving.
    const initialize = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "x" } },
    };
    const refused = await fetch(open.url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(initialize),
    });
    await refused.body?.cancel();
    assertEquals(refused.status, 401, "the endpoint answers and wants a key");
  } finally {
    await open.close();
  }
}

Deno.test("endpoint: hostile: many held ports in a row leave nothing running, and one gateway opens the next", async () => {
  const held = hold(20);
  const shared = gateway();
  // Twenty attempts fail, none leaving its sweeping behind; the same gateway then opens on a free port.
  try {
    assertEquals(intervalsLeft(() => triedAndRefused(shared, held.ports)), 0, "no attempt left it");
    await opensAndAnswers(shared, held.ports);
  } finally {
    held.release();
  }
});

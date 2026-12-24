/**
 * @module
 * The agent endpoint when another program holds its usual port (#4015, ADR-0684), on the core as
 * the worker starts it: it opens on a fallback, the snapshot carries the address really in use and
 * says it moved, the fallback is kept in the app data folder, the next start tries it first, and a
 * start once the usual port is free goes back to it. Two apps each get an address of their own,
 * and a held port that cannot be passed over leaves the app running without the endpoint.
 * Hostile: a port file written by someone else, a port file naming a port that is held, and every
 * port in the fallback span held.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { join } from "@std/path";
import { APP_SNAPSHOT } from "@notorious/protocol";
import { read } from "@notorious/validation";
import type { CoreStart } from "../src/coreMessages.ts";
import { type CoreParts } from "../src/coreService.ts";
import { startCoreParts } from "../src/coreParts.ts";
import { NO_FOLDER_DIALOG } from "../src/folderDialogPort.ts";
import { AGENT_PORT_FILE, FALLBACK_SPAN } from "../src/agentPort.ts";

import { removeWithRetry } from "#test-kit";
/**
 * A free port of this computer, found by listening on port 0 and letting go of it.
 */
function freePort(): number {
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  const { addr } = listener;
  listener.close();
  assert(addr.transport === "tcp", "a listener on a port");
  return addr.port;
}

/**
 * Holds `port` as another program would; `release` lets it go.
 */
function holdPort(port: number): { readonly release: () => void } {
  const listener = Deno.listen({ hostname: "127.0.0.1", port });
  return { release: () => listener.close() };
}

/**
 * The port in an address.
 */
const portOf = (url: string | null) => Number(new URL(url ?? "http://none").port);

/**
 * A start that names `usual` as the endpoint's usual port, in `folder`.
 */
function startAt(folder: string, usual: number): CoreStart {
  return {
    type: "start",
    appFolder: join(folder, "app"),
    person: "Sam",
    home: folder,
    folderDialog: false,
    build: "b1",
    agentPort: usual,
  };
}

/**
 * Starts the core parts, answers what `body` makes of them, and closes them.
 */
async function withParts<Made>(
  start: CoreStart,
  body: (parts: CoreParts) => Promise<Made>,
): Promise<Made> {
  const parts = await startCoreParts(start, NO_FOLDER_DIALOG, () => "b1");
  try {
    return await body(parts);
  } finally {
    parts.bridge.close();
    await parts.agents?.close();
    await parts.core.close();
    parts.appState?.close();
  }
}

/**
 * The agent address and moved flag the page sees in the app's snapshot.
 */
async function shown(
  parts: CoreParts,
): Promise<{ url: string | null; moved: boolean | undefined }> {
  const reply = await parts.bridge.receive({
    type: "request",
    id: 1,
    method: "app.state",
    params: {},
  });
  assert(
    typeof reply === "object" && reply !== null && "ok" in reply && reply.ok === true &&
      "value" in reply,
    `the snapshot answered: ${JSON.stringify(reply).slice(0, 300)}`,
  );
  const snapshot = read(APP_SNAPSHOT, reply.value);
  return { url: snapshot.agentEndpoint, moved: snapshot.agentEndpointMoved };
}

/**
 * Runs `body` with a scratch folder, which is removed after.
 */
async function inFolder(body: (folder: string) => Promise<void>): Promise<void> {
  const folder = await Deno.realPath(await Deno.makeTempDir({ prefix: "notorious-fallback-" }));
  try {
    await body(folder);
  } finally {
    await removeWithRetry(folder);
  }
}

Deno.test("agent port fallback: a free usual port is used and nothing is kept", async () => {
  await inFolder(async (folder) => {
    const usual = freePort();
    const seen = await withParts(startAt(folder, usual), async (parts) => {
      assertEquals(portOf(parts.agents?.url ?? null), usual);
      return await shown(parts);
    });
    assertEquals(portOf(seen.url), usual);
    assertEquals(seen.moved, false);
    const kept = await Deno.stat(join(folder, "app", AGENT_PORT_FILE)).catch(() => null);
    assertEquals(kept, null, "no fallback was chosen, so none is kept");
  });
});

Deno.test("agent port fallback: a held usual port leaves the endpoint on the next free one, shown as moved", async () => {
  await inFolder(async (folder) => {
    const usual = freePort();
    const holder = holdPort(usual);
    try {
      const seen = await withParts(startAt(folder, usual), shown);
      assert(seen.url !== null, "the endpoint opened");
      assertNotEquals(portOf(seen.url), usual);
      assertEquals(seen.moved, true);
      const file = JSON.parse(await Deno.readTextFile(join(folder, "app", AGENT_PORT_FILE)));
      assertEquals(file, { port: portOf(seen.url) }, "the fallback is kept for the next start");
    } finally {
      holder.release();
    }
  });
});

Deno.test("agent port fallback: the next start tries the kept fallback first, and goes back to the usual port once free", async () => {
  await inFolder(async (folder) => {
    const usual = freePort();
    const holder = holdPort(usual);
    let fallback = 0;
    try {
      fallback = portOf((await withParts(startAt(folder, usual), shown)).url);
      // Somebody else takes the port after it: the kept fallback, held, is passed over.
      const second = await withParts(startAt(folder, usual), shown);
      assertEquals(portOf(second.url), fallback, "the same fallback, free again, is used again");
      const takenOver = holdPort(fallback);
      try {
        const third = await withParts(startAt(folder, usual), shown);
        assertNotEquals(portOf(third.url), fallback);
        assertNotEquals(portOf(third.url), usual);
        assertEquals(third.moved, true);
      } finally {
        takenOver.release();
      }
    } finally {
      holder.release();
    }
    const back = await withParts(startAt(folder, usual), shown);
    assertEquals([portOf(back.url), back.moved], [usual, false], "back on the usual port");
  });
});

Deno.test("agent port fallback: two apps at once each get an address of their own, both reachable", async () => {
  await inFolder(async (first) => {
    await inFolder(async (second) => {
      const usual = freePort();
      await withParts(
        startAt(first, usual),
        (one) =>
          withParts(startAt(second, usual), async (two) => {
            const addresses = [one.agents?.url ?? "", two.agents?.url ?? ""];
            assertNotEquals(one.agents?.url, two.agents?.url);
            assertEquals(portOf(one.agents?.url ?? null), usual);
            assertEquals((await shown(one)).moved, false);
            assertEquals((await shown(two)).moved, true);
            for (const url of addresses) {
              const response = await fetch(url, { method: "POST", body: "{}" });
              await response.body?.cancel();
              assert(response.status < 500, `${url} answered ${response.status}`);
            }
          }),
      );
    });
  });
});

Deno.test("agent port fallback: hostile: a port file naming a held port, the usual port or nonsense is passed over", async () => {
  // The files tried: the held fallback, the usual port, a port out of range, a port as text, and
  // no JSON at all. Each start passes the file over and still opens an endpoint.
  const contents = (held: number, usual: number) => [
    JSON.stringify({ port: held }),
    JSON.stringify({ port: usual }),
    JSON.stringify({ port: 99_999 }),
    '{"port":"47330"}',
    "garbage",
  ];
  for (const index of [0, 1, 2, 3, 4]) {
    await inFolder(async (folder) => {
      const usual = freePort();
      const held = freePort();
      const holders = [holdPort(usual), holdPort(held)];
      try {
        await Deno.mkdir(join(folder, "app"), { recursive: true });
        await Deno.writeTextFile(
          join(folder, "app", AGENT_PORT_FILE),
          contents(held, usual)[index] ?? "",
        );
        const seen = await withParts(startAt(folder, usual), shown);
        assert(seen.url !== null, `the endpoint opened with file ${index}`);
        assert(![usual, held].includes(portOf(seen.url)), "neither held port was taken");
        assertEquals(seen.moved, true);
      } finally {
        holders.forEach((holder) => holder.release());
      }
    });
  }
});

Deno.test("agent port fallback: hostile: every port of the fallback span held still opens one the system gives", async () => {
  await inFolder(async (folder) => {
    // A run of free ports is found by trying; the usual port is the first of the span.
    const usual = freePort();
    const holders: { release: () => void }[] = [];
    for (let port = usual; port <= usual + FALLBACK_SPAN && port <= 65_535; port++) {
      try {
        holders.push(holdPort(port));
      } catch (error) {
        // A port in the span already in use is held by someone else, which is what is wanted.
        assert(error instanceof Deno.errors.AddrInUse, "only a held port is passed over");
      }
    }
    try {
      const seen = await withParts(startAt(folder, usual), shown);
      assert(seen.url !== null, "the endpoint still opened");
      assert(
        portOf(seen.url) < usual || portOf(seen.url) > usual + FALLBACK_SPAN,
        "on a port outside the held span",
      );
      assertEquals(seen.moved, true);
    } finally {
      holders.forEach((holder) => holder.release());
    }
  });
});

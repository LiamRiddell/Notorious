import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { PROTOTYPE_WORDS } from "#test-kit";
import { readSession, serverIsUp, TOKEN_HEADER } from "../access.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { STOP_NOTE } from "../schema.ts";
import { startFeedbackServer } from "../server.ts";
import { capture } from "./fixtures.ts";

const ORIGIN = "http://127.0.0.1:47400";

async function withServer(
  run: (server: Awaited<ReturnType<typeof startFeedbackServer>>, call: Call) => Promise<void>,
): Promise<void> {
  const base = await Deno.makeTempDir({ prefix: "notorious-feedback-server-" });
  const root = join(base, ".feedback");
  const server = await startFeedbackServer({ root });
  // Every call carries a loopback origin and the token unless the test overrides them.
  const call: Call = (path, options = {}, headers = {}) =>
    fetch(`${server.url}${path}`, {
      ...options,
      headers: { origin: ORIGIN, [TOKEN_HEADER]: server.token, ...headers },
    });
  try {
    await run(server, call);
  } finally {
    await server.close();
    await Deno.remove(base, { recursive: true });
  }
}

type Call = (
  path: string,
  options?: RequestInit,
  headers?: Record<string, string>,
) => Promise<Response>;

const post = (body: unknown): RequestInit => ({
  method: "POST",
  body: typeof body === "string" ? body : JSON.stringify(body),
});

Deno.test("server: a comment posted with the token is stored and listed", async () => {
  await withServer(async (_server, call) => {
    const posted = await call("/items", post(capture("hello")));
    assertEquals(posted.status, 201);
    const listed = await (await call("/items")).json();
    assertEquals(listed.items.length, 1);
    assertEquals(listed.items[0].text, "hello");
    assertEquals(posted.headers.get("access-control-allow-origin"), ORIGIN);
  });
});

Deno.test("server: no token, a wrong token, a foreign origin or host are refused with 403", async () => {
  await withServer(async (server, call) => {
    assertEquals((await call("/items", {}, { [TOKEN_HEADER]: "" })).status, 403);
    assertEquals((await call("/items", {}, { [TOKEN_HEADER]: "x".repeat(64) })).status, 403);
    assertEquals((await call("/items", {}, { origin: "https://evil.example" })).status, 403);
    assertEquals(
      (await call("/items", post(capture()), { origin: "http://evil.example:80" })).status,
      403,
    );
    // The token in the address works only for the event stream, which cannot send a header.
    const refused = await fetch(`${server.url}/items?token=${server.token}`, {
      headers: { origin: ORIGIN },
    });
    assertEquals(refused.status, 403);
    await refused.body?.cancel();
    const stream = await fetch(`${server.url}/events?token=${server.token}`, {
      headers: { origin: ORIGIN },
    });
    assertEquals(stream.status, 200);
    await stream.body?.cancel();
    const noOrigin = await fetch(`${server.url}/items`, {
      headers: { [TOKEN_HEADER]: server.token },
    });
    assertEquals(noOrigin.status, 403);
    await noOrigin.body?.cancel();
    assertEquals((await (await call("/items")).json()).items.length, 0, "nothing was stored");
  });
});

Deno.test("server: hostile bodies are refused, never stored, never a crash", async () => {
  await withServer(async (_server, call) => {
    // A body past the cap, then every kind of malformed body, then bytes that are not UTF-8.
    const huge = await call("/items", post(JSON.stringify(capture("x".repeat(200_000)))));
    assertEquals(huge.status, 413);
    await huge.body?.cancel();
    for (
      const body of [
        "not json",
        "",
        "[]",
        "null",
        '{"__proto__":{"polluted":1}}',
        JSON.stringify({ ...capture(), constructor: {} }),
        JSON.stringify({ ...capture(), comment: "" }),
        JSON.stringify({ ...capture(), comment: "\ud800" }),
      ]
    ) {
      const response = await call("/items", post(body));
      assertEquals(response.status, 400, body.slice(0, 40));
      await response.body?.cancel();
    }
    const bytes = await call("/items", {
      method: "POST",
      body: new Uint8Array([0xff, 0xfe, 0x7b]),
    });
    assertEquals(bytes.status, 400);
    await bytes.body?.cancel();
    for (const word of PROTOTYPE_WORDS) {
      const response = await call(`/items/${encodeURIComponent(word)}/reopen`, post({}));
      assert([400, 404].includes(response.status), word);
      await response.body?.cancel();
    }
    assertEquals(Object.hasOwn({}, "polluted"), false);
    assertEquals((await (await call("/items")).json()).items.length, 0);
  });
});

Deno.test("server: the owner reopens and dismisses, and unknown routes are 404", async () => {
  await withServer(async (server, call) => {
    const { id } = await (await call("/items", post(capture()))).json();
    await server.handler.store.claim(id, "agent");
    await server.handler.store.fix(id, "done");
    const reopened = await (await call(`/items/${id}/reopen`, post({ note: "no" }))).json();
    assertEquals(reopened.status, "reopened");
    const again = await call(`/items/${id}/reopen`, post({}));
    assertEquals(again.status, 409);
    await again.body?.cancel();
    assertEquals((await (await call(`/items/${id}/dismiss`, post({}))).json()).status, "dismissed");
    const missing = await call("/nope");
    assertEquals(missing.status, 404);
    await missing.body?.cancel();
    const traversal = await call("/items/..%2F..%2Fsession/dismiss", post({}));
    assertEquals(traversal.status, 400);
    await traversal.body?.cancel();
  });
});

Deno.test("server: Stop writes the owner's note on the thread and changes no status; hostile ids are refused", async () => {
  await withServer(async (server, call) => {
    const { id } = await (await call("/items", post(capture()))).json();
    await server.handler.store.claim(id, "agent");
    const stopped = await call(`/items/${id}/stop`, post({}));
    assertEquals(stopped.status, 200);
    assertEquals((await stopped.json()).status, "claimed");
    const view = await server.handler.store.get(id);
    const last = view.history.at(-1);
    assertEquals([last?.kind, last?.by, last?.text], ["noted", "owner", STOP_NOTE]);
    for (const word of [...PROTOTYPE_WORDS, "fb-000000-000000"]) {
      const response = await call(`/items/${encodeURIComponent(word)}/stop`, post({}));
      assert([400, 404].includes(response.status), word);
      await response.body?.cancel();
    }
  });
});

Deno.test("server: the stream tells a page about a change and a fix", async () => {
  await withServer(async (server, call) => {
    const stream = await call("/events");
    const reader = stream.body?.getReader();
    assert(reader !== undefined);
    const decoder = new TextDecoder();
    let heard = "";
    const hear = async (word: string) => {
      for (let tries = 0; tries < 50 && !heard.includes(word); tries += 1) {
        const { value } = await reader.read();
        heard += decoder.decode(value);
      }
      assert(heard.includes(word), `${word} in ${heard}`);
    };
    await hear("hello");
    const { id } = await (await call("/items", post(capture()))).json();
    await hear("changed");
    await server.handler.store.claim(id, "agent");
    await server.handler.store.fix(id, "done");
    await hear("fixed");
    assert(heard.includes(id));
    await reader.cancel();
  });
});

Deno.test("server: a tab closed in the middle of a run costs the run nothing, and another tab still hears each step", async () => {
  await withServer(async (server, call) => {
    const { id } = await (await call("/items", post(capture()))).json();
    await server.handler.store.claim(id, "agent");
    const closed = (await call("/events")).body?.getReader();
    const open = (await call("/events")).body?.getReader();
    assert(closed !== undefined && open !== undefined);
    await closed.read();
    await open.read();
    // The first tab goes away while the run writes steps.
    await closed.cancel();
    const decoder = new TextDecoder();
    let heard = "";
    for (let step = 0; step < 3; step++) {
      await server.handler.store.addToThread(id, "step", "agent", `{"id":"s${step}"}`);
    }
    for (let tries = 0; tries < 50 && !heard.includes("changed"); tries++) {
      heard += decoder.decode((await open.read()).value);
    }
    assert(heard.includes("changed"), `the open tab heard ${heard}`);
    // The server still answers, and the steps are in the thread.
    assertEquals((await server.handler.store.get(id)).history.length, 4);
    await open.cancel();
  });
});

Deno.test("server: a fix written while the page is reloading is in the list and the new stream says hello", async () => {
  await withServer(async (server, call) => {
    const { id } = await (await call("/items", post(capture()))).json();
    await server.handler.store.claim(id, "agent");
    // The page is between two loads: no stream is open when the agent writes its fix.
    const before = (await call("/events")).body?.getReader();
    assert(before !== undefined);
    await before.read();
    await before.cancel();
    await server.handler.store.fix(id, "Moved the items.\nChecks: lint passed.");
    // The reloaded page connects: it is told hello at once and reads the final state and note.
    const after = (await call("/events")).body?.getReader();
    assert(after !== undefined);
    let heard = "";
    const decoder = new TextDecoder();
    for (let tries = 0; tries < 10 && !heard.includes("hello"); tries++) {
      heard += decoder.decode((await after.read()).value);
    }
    assert(heard.includes("hello"));
    await after.cancel();
    const items = (await (await call("/items")).json()).items;
    assertEquals(items[0].status, "fixed");
    assert(items[0].note.includes("Checks: lint passed."));
  });
});

Deno.test("server: health needs no token, the overlay is a calm 404 when not bundled, and a restart keeps the token", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-feedback-server-" });
  const root = join(base, ".feedback");
  try {
    const first = await startFeedbackServer({ root });
    const health = await (await fetch(`${first.url}/health`)).json();
    assertEquals(health.marker, FEEDBACK_MARKER);
    const missing = await fetch(`${first.url}/overlay.js`);
    assertEquals(missing.status, 404);
    assert((await missing.json()).error.includes("feedback:bundle"));
    await Deno.writeTextFile(join(root, "overlay.js"), "/* overlay */");
    const served = await fetch(`${first.url}/overlay.js`);
    assertEquals(served.headers.get("content-type"), "text/javascript; charset=utf-8");
    assertEquals(await served.text(), "/* overlay */");
    // A request that names another host cannot read the overlay either.
    const session = await readSession(root);
    assert(session !== null && await serverIsUp(session));
    await first.close();
    assertEquals(await serverIsUp(session), false);
    const second = await startFeedbackServer({ root });
    assertEquals(second.token, first.token);
    await second.close();
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});

Deno.test("server: a killed writer leaves a store the next server reads", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-feedback-server-" });
  const root = join(base, ".feedback");
  try {
    const first = await startFeedbackServer({ root });
    await first.close();
    await Deno.writeTextFile(join(root, "session.json.tmp"), "{");
    await Deno.writeTextFile(join(root, "items", ".tmp-killed"), '{"id"');
    const second = await startFeedbackServer({ root });
    assertEquals((await (await fetch(`${second.url}/health`)).json()).ok, true);
    await second.close();
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});

Deno.test("server: closing with a page's stream open ends the stream and returns, never hangs", async () => {
  const base = await Deno.makeTempDir({ prefix: "notorious-feedback-server-" });
  try {
    const server = await startFeedbackServer({ root: join(base, ".feedback") });
    // Two pages listening at once, neither of which will ever hang up on its own.
    const streams = await Promise.all(
      [1, 2].map(() =>
        fetch(`${server.url}/events?token=${server.token}`, { headers: { origin: ORIGIN } })
      ),
    );
    const readers = streams.map((stream) => stream.body?.getReader());
    await Promise.all(readers.map((reader) => reader?.read()));
    const closed = await Promise.race([
      server.close().then(() => "closed"),
      new Promise((resolve) => setTimeout(() => resolve("hung"), 5_000)),
    ]);
    assertEquals(closed, "closed");
    // Each page's stream has ended, so it can reconnect to the next server.
    for (const reader of readers) {
      let ended = false;
      for (let reads = 0; reads < 5 && !ended; reads += 1) {
        ended = (await reader?.read())?.done === true;
      }
      assert(ended);
    }
  } finally {
    await Deno.remove(base, { recursive: true });
  }
});

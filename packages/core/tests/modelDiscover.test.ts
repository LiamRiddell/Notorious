/**
 * @module
 * One discovery of a provider's models as the model worker runs it (ADR-0539 decisions 3 and 9,
 * agent chat step 12b): the address rule, the fenced `fetch`, the kind's shape and filter, and the
 * reading of what another thread sends back. A hostile or broken server, a bad message and a
 * thread that sends more than it may each end in a reason, never a throw or a key in a reply.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { PROTOTYPE_WORDS } from "#test-kit";
import { discoverCall, readDiscovery, UNREACHABLE_DISCOVERY } from "../src/modelDiscover.ts";
import { handleModelMessage, type ModelReply } from "../src/modelCall.ts";

const KEY = "sk-SECRETKEY-0123456789";

/**
 * A server on this computer that answers every request with `answer`, and what it was asked.
 */
function server(answer: (request: Request) => Response | Promise<Response>) {
  const seen: Array<{ path: string; headers: Headers }> = [];
  const running = Deno.serve({ hostname: "127.0.0.1", port: 0, onListen: () => {} }, (request) => {
    seen.push({ path: new URL(request.url).pathname, headers: request.headers });
    return answer(request);
  });
  return {
    seen,
    address: `http://127.0.0.1:${running.addr.port}/v1`,
    close: () => running.shutdown(),
  };
}

Deno.test("discover: an Ollama-style list is read, the kind's shape and filter applied, and the key sent as the kind says", async () => {
  const ollama = server(() => Response.json({ data: [{ id: "llama3.2:3b" }, { id: "qwen3:8b" }] }));
  const openai = server(() =>
    Response.json({
      data: [{ id: "gpt-5" }, { id: "text-embedding-3-small" }, { id: "whisper-1" }],
    })
  );
  const anthropic = server(() => Response.json({ data: [{ id: "claude-sonnet-5-5" }] }));
  try {
    assertEquals(await discoverCall({ endpoint: ollama.address, kind: "ollama", key: null }), {
      offered: true,
      models: ["llama3.2:3b", "qwen3:8b"],
      truncated: false,
    });
    assertEquals(ollama.seen[0]?.path, "/v1/models");
    assertFalse(ollama.seen[0]?.headers.has("authorization"), "no key, no header");
    // OpenAI's own kind drops what cannot chat; the others keep every name they list.
    const listed = await discoverCall({ endpoint: openai.address, kind: "openai", key: KEY });
    assertEquals(listed.offered && listed.models, ["gpt-5"]);
    assertEquals(openai.seen[0]?.headers.get("authorization"), `Bearer ${KEY}`);
    const hosted = await discoverCall({ endpoint: openai.address, kind: "hosted", key: KEY });
    assertEquals(hosted.offered && hosted.models.length, 3);
    await discoverCall({ endpoint: anthropic.address, kind: "anthropic", key: KEY });
    assertEquals(anthropic.seen[0]?.headers.get("x-api-key"), KEY);
    assertFalse(anthropic.seen[0]?.headers.has("authorization"));
  } finally {
    await Promise.all([ollama.close(), openai.close(), anthropic.close()]);
  }
});

Deno.test("discover: an address the rule refuses is never called, and says nothing of the address or the key", async () => {
  for (
    const endpoint of [
      "http://models.example.com/v1",
      "https://user:pass@models.example.com/v1",
      "https://models.example.com/v1?key=1",
      "https://\u043Edels.example.com/v1",
      "ftp://x.example.com",
      "not an address",
      "",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    const found = await discoverCall({ endpoint, kind: "hosted", key: KEY });
    assertEquals(found, { offered: false, reason: "not-protocol" }, endpoint);
    assertFalse(JSON.stringify(found).includes("SECRETKEY"));
  }
});

Deno.test("discover: a kind this build does not know is read as an OpenAI-compatible list, with no filter", async () => {
  const strange = server(() => Response.json({ data: [{ id: "text-embedding-x" }] }));
  try {
    const found = await discoverCall({ endpoint: strange.address, kind: "__proto__", key: null });
    assertEquals(found.offered && found.models, ["text-embedding-x"]);
  } finally {
    await strange.close();
  }
});

Deno.test("discover: a page, a redirect, a refusal and a server that is gone are each a reason", async () => {
  // Four servers, each answering the way a broken or hostile one does.
  const page = server(() =>
    new Response("<html>hi</html>", { headers: { "content-type": "text/html" } })
  );
  const redirect = server(() =>
    new Response(null, { status: 302, headers: { location: "http://127.0.0.1:1/x" } })
  );
  const refuses = server(() => Response.json({ error: `bad key ${KEY}` }, { status: 401 }));
  const gone = server(() => new Response("x"));
  const goneAddress = gone.address;
  await gone.close();
  try {
    assertEquals(await discoverCall({ endpoint: page.address, kind: "local", key: null }), {
      offered: false,
      reason: "not-protocol",
    });
    assertEquals(await discoverCall({ endpoint: redirect.address, kind: "local", key: KEY }), {
      offered: false,
      reason: "not-protocol",
    });
    const refused = await discoverCall({ endpoint: refuses.address, kind: "hosted", key: KEY });
    assertEquals(refused, { offered: false, reason: "key-refused" });
    assertFalse(JSON.stringify(refused).includes("SECRETKEY"));
    assertEquals(await discoverCall({ endpoint: goneAddress, kind: "local", key: null }), {
      offered: false,
      reason: "unreachable",
    });
  } finally {
    await Promise.all([page.close(), redirect.close(), refuses.close()]);
  }
});

Deno.test("discover: a list too large to be a list is read as not the protocol, never held in memory", async () => {
  const body = JSON.stringify({
    data: Array.from({ length: 30_000 }, (_, i) => ({ id: `m${i}`, pad: "x".repeat(100) })),
  });
  const huge = server(() =>
    new Response(body, { headers: { "content-type": "application/json" } })
  );
  try {
    assert(body.length > 2 * 1024 * 1024);
    assertEquals(await discoverCall({ endpoint: huge.address, kind: "local", key: null }), {
      offered: false,
      reason: "not-protocol",
    });
  } finally {
    await huge.close();
  }
});

Deno.test("discover: the worker answers a message with the list under its id, and a bad message with an error that names a field, never a value", async () => {
  // A good message is answered under its id; four bad ones are refused naming a field, not a value.
  const ollama = server(() => Response.json({ data: [{ id: "m1" }] }));
  try {
    const replies: ModelReply[] = [];
    const handled = handleModelMessage(
      { type: "model.discover", id: 4, endpoint: ollama.address, kind: "ollama", key: null },
      (reply) => replies.push(reply),
    );
    assertEquals(handled, true);
    for (let tries = 0; tries < 100 && replies.length === 0; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assertEquals(replies, [{
      type: "model.discovered",
      id: 4,
      discovery: { offered: true, models: ["m1"], truncated: false },
    }]);
    const bad: ModelReply[] = [];
    for (
      const message of [
        { type: "model.discover", id: -1, endpoint: ollama.address, kind: "ollama", key: null },
        { type: "model.discover", id: 1, endpoint: 5, kind: "ollama", key: KEY },
        {
          type: "model.discover",
          id: 1,
          endpoint: ollama.address,
          kind: "ollama",
          key: "k".repeat(5_000),
        },
        {
          type: "model.discover",
          id: 1,
          endpoint: ollama.address,
          kind: "ollama",
          key: KEY,
          extra: 1,
        },
      ]
    ) {
      assertEquals(handleModelMessage(message, (reply) => bad.push(reply)), true);
    }
    assertEquals(bad.length, 4);
    assertFalse(JSON.stringify(bad).includes("SECRETKEY"), "no key in a refusal");
    assertEquals(handleModelMessage({ type: "something.else" }, () => {}), false);
  } finally {
    await ollama.close();
  }
});

Deno.test("readDiscovery: another thread's list is read again by the rules that made it, and its reason must be one of four", () => {
  assertEquals(readDiscovery({ offered: true, models: ["a", "b"], truncated: true }), {
    offered: true,
    models: ["a", "b"],
    truncated: true,
  });
  // Duplicates and prototype names go; a name that is not plain text makes the whole answer none.
  assertEquals(
    readDiscovery({
      offered: true,
      models: ["a", "a", "__proto__", "constructor", "b"],
      truncated: false,
    }),
    { offered: true, models: ["a", "b"], truncated: false },
  );
  for (const reason of ["unreachable", "not-offered", "not-protocol", "key-refused"] as const) {
    assertEquals(readDiscovery({ offered: false, reason }), { offered: false, reason });
  }
  for (
    const hostile of [
      null,
      undefined,
      "x",
      7,
      [],
      {},
      { offered: false, reason: "Visit evil.example" },
      { offered: false, reason: "__proto__" },
      { offered: true, models: "no" },
      { offered: true, models: [1, 2] },
      { offered: true, models: Array.from({ length: 501 }, (_, i) => `m${i}`) },
      { offered: true, models: ["x".repeat(201)] },
      { offered: true, models: [""] },
    ]
  ) {
    assertEquals(
      readDiscovery(hostile),
      UNREACHABLE_DISCOVERY,
      JSON.stringify(hostile)?.slice(0, 40),
    );
  }
  // Names that cannot be shown are dropped one by one.
  assertEquals(
    readDiscovery({
      offered: true,
      models: ["ok", "has space", "bidi\u202E", "new\nline"],
      truncated: false,
    }),
    { offered: true, models: ["ok"], truncated: false },
  );
});

Deno.test("discover: a failure that is not ours is logged by its kind alone, never with the key it carried", async () => {
  const lines: string[] = [];
  const unroute = routeErrorLog((line) => lines.push(line));
  try {
    // The body of the answer fails with an error whose message holds the key.
    const broken = server(() =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error(`broken with ${KEY}`));
          },
        }),
        { headers: { "content-type": "application/json" } },
      )
    );
    try {
      const found = await discoverCall({ endpoint: broken.address, kind: "hosted", key: KEY });
      assertEquals(found.offered, false);
    } finally {
      await broken.close();
    }
  } finally {
    unroute();
  }
  assertFalse(lines.join("\n").includes("SECRETKEY"), "no key in the log");
});

Deno.test("discover: a key in a message must be printable ASCII, so a line break never reaches a header", () => {
  const bad: ModelReply[] = [];
  for (const key of ["a b", "line\nbreak", "caf\u00e9", "\u202Eevil"]) {
    handleModelMessage(
      { type: "model.discover", id: 1, endpoint: "http://127.0.0.1:1/v1", kind: "ollama", key },
      (reply) => bad.push(reply),
    );
  }
  assertEquals(bad.length, 4);
  assert(bad.every((reply) => reply.type === "error"));
});

Deno.test("discover: names of 100 characters are kept and of 101 are dropped, the most a model's name may be", () => {
  const found = readDiscovery({
    offered: true,
    models: ["a".repeat(100)],
    truncated: false,
  });
  assertEquals(found.offered && found.models.length, 1);
  assertEquals(
    readDiscovery({ offered: true, models: ["a".repeat(101)], truncated: false }),
    UNREACHABLE_DISCOVERY,
  );
});

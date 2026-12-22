/**
 * @module
 * Model discovery from `/v1/models` (ADR-0530 decision 6, item 4): offered where the server lists,
 * free text where it does not, bounded where the list is hostile, and always through the fence.
 */
import { assertEquals, assertFalse } from "@std/assert";
import { checkModelAddress } from "../src/addressRule.ts";
import { createFencedFetch } from "../src/fencedFetch.ts";
import {
  discoverModels,
  type Discovery,
  MAX_DISCOVERED_MODELS,
  MAX_DISCOVERED_NAME,
  modelNamesOf,
} from "../src/modelDiscovery.ts";
import { NOT_CHAT_NAMES } from "../src/providerKinds.ts";
import { fixtureAnswer, startFixtureServer } from "./fixtureServer.ts";

function discover(address: string, key: string | null = null) {
  const checked = checkModelAddress(address);
  return discoverModels(
    checked,
    createFencedFetch({ address: checked, firstByteMilliseconds: 500 }),
    key,
  );
}

/**
 * The names a discovery found, or none.
 */
function namesOf(found: Discovery): readonly string[] {
  return found.offered ? found.models : [];
}

Deno.test("an Ollama-shaped server lists its models", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaModels.json"));
  try {
    assertEquals(await discover(server.address), {
      offered: true,
      models: ["llama3.2:3b", "gemma:2b", "qwen3:8b"],
      truncated: false,
    });
    assertEquals(server.requests[0]?.path, "/v1/models");
    assertEquals(server.requests[0]?.method, "GET");
    assertFalse("authorization" in (server.requests[0]?.headers ?? {}), "no key, no header");
  } finally {
    await server.close();
  }
});

Deno.test("an LM Studio-shaped server lists its models, a key sent as the one header", async () => {
  const server = startFixtureServer(() => fixtureAnswer("lmStudioModels.json"));
  try {
    const found = await discover(server.address, "sk-lm");
    assertEquals(found.offered && found.models[0], "qwen2.5-7b-instruct");
    assertEquals(server.requests[0]?.headers["authorization"], "Bearer sk-lm");
  } finally {
    await server.close();
  }
});

Deno.test("Anthropic's list is asked for with its own key header", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaModels.json"));
  try {
    const checked = checkModelAddress(server.address);
    await discoverModels(checked, createFencedFetch({ address: checked }), "sk-ant", "anthropic");
    const headers = server.requests[0]?.headers ?? {};
    assertEquals(headers["x-api-key"], "sk-ant");
    assertEquals(headers["anthropic-version"], "2023-06-01");
    assertFalse("authorization" in headers);
  } finally {
    await server.close();
  }
});

Deno.test("a server with no list (404 or 405) leaves the name free text", async () => {
  for (const status of [404, 405, 501]) {
    const server = startFixtureServer(() => ({
      status,
      contentType: "application/json",
      body: "{}",
    }));
    try {
      assertEquals(await discover(server.address), { offered: false, reason: "not-offered" });
    } finally {
      await server.close();
    }
  }
});

Deno.test("an HTML page, a body that is not JSON and a body of the wrong shape are not a list", async () => {
  for (
    const answer of [
      await fixtureAnswer("htmlPage.html"),
      { contentType: "application/json", body: "not json {" },
      { contentType: "application/json", body: '{"models":[{"id":"x"}]}' },
      { contentType: "application/json", body: "[]" },
    ]
  ) {
    const server = startFixtureServer(() => answer);
    try {
      assertEquals(await discover(server.address), { offered: false, reason: "not-protocol" });
    } finally {
      await server.close();
    }
  }
});

Deno.test("a server that is not there is a reason, not a throw", async () => {
  const server = startFixtureServer(() => fixtureAnswer("ollamaModels.json"));
  const address = server.address;
  await server.close();
  assertEquals(await discover(address), { offered: false, reason: "unreachable" });
});

Deno.test("a list of thousands is cut at the limit, without duplicates, and says so", async () => {
  const data = Array.from({ length: 5000 }, (_, index) => ({ id: `model-${index % 4000}` }));
  const server = startFixtureServer(() => ({
    contentType: "application/json",
    body: JSON.stringify({ data }),
  }));
  try {
    const found = await discover(server.address);
    assertEquals(found.offered && found.models.length, MAX_DISCOVERED_MODELS);
    assertEquals(found.offered && found.truncated, true);
    assertEquals(found.offered && new Set(found.models).size, MAX_DISCOVERED_MODELS);
  } finally {
    await server.close();
  }
});

Deno.test("modelNamesOf keeps plain names only: no hidden characters, spaces, long or odd entries", () => {
  const body = {
    data: [
      { id: "ok:7b" },
      { id: "has space" },
      { id: "x".repeat(MAX_DISCOVERED_NAME + 1) },
      { id: "" },
      { id: 5 },
      { id: "bidi‮" },
      { id: "new\nline" },
      { name: "no id" },
      null,
      "text",
      { id: "second" },
    ],
  };
  assertEquals(modelNamesOf(body), { models: ["ok:7b", "second"], truncated: false });
  assertEquals(modelNamesOf({ data: "no" }), null);
  assertEquals(modelNamesOf(null), null);
  // ADR-0539 decision 9: a prototype name is dropped, so a name can never be used to reach one.
  for (const word of ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf"]) {
    assertEquals(modelNamesOf({ data: [{ id: word }, { id: "kept" }] })?.models, ["kept"], word);
  }
});

Deno.test("discovery cannot leave the fence: a body naming another host changes nothing", async () => {
  const server = startFixtureServer(() => ({
    contentType: "application/json",
    body: JSON.stringify({ data: [{ id: "http://169.254.169.254/latest" }] }),
  }));
  try {
    await discover(server.address);
    assertEquals(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

/**
 * What discovery finds at a server that refuses the key with `status` and echoes the key back.
 */
async function discoverRefused(status: number): Promise<Discovery> {
  const server = startFixtureServer((request) => ({
    status,
    contentType: "application/json",
    body: JSON.stringify({ error: { message: `bad key ${request.headers["authorization"]}` } }),
  }));
  try {
    return await discover(server.address, "sk-SECRETKEY-1");
  } finally {
    await server.close();
  }
}

Deno.test("a key the server refuses is a code, never the server's words or the key", async () => {
  for (const status of [401, 403]) {
    const found = await discoverRefused(status);
    assertEquals(found, { offered: false, reason: "key-refused" });
    assertFalse(JSON.stringify(found).includes("SECRETKEY"));
  }
});

Deno.test("a server in trouble or short of patience is unreachable, and one that does not do lists has none", async () => {
  for (
    const [status, reason] of [
      [408, "unreachable"],
      [429, "unreachable"],
      [500, "unreachable"],
      [503, "unreachable"],
      [501, "not-offered"],
      [418, "not-offered"],
    ] as const
  ) {
    const server = startFixtureServer(() => ({
      status,
      contentType: "application/json",
      body: "{}",
    }));
    try {
      assertEquals(await discover(server.address), { offered: false, reason }, String(status));
    } finally {
      await server.close();
    }
  }
});

Deno.test("a redirect, even to the host the person configured, is refused and never followed", async () => {
  const target = startFixtureServer(() => fixtureAnswer("ollamaModels.json"));
  const server = startFixtureServer(() => ({
    status: 302,
    contentType: "text/plain",
    body: "",
    headers: { location: `${target.address}/models` },
  }));
  try {
    assertEquals(await discover(server.address, "sk-SECRETKEY-1"), {
      offered: false,
      reason: "not-protocol",
    });
    assertEquals(target.requests.length, 0, "nothing reached the other host, and no key with it");
  } finally {
    await server.close();
    await target.close();
  }
});

Deno.test("a server that never answers, and one that answers a byte at a time, end as unreachable", async () => {
  // One server never sends headers and one stalls after a few bytes; the fence's limits cut both.
  const silent = startFixtureServer(() => ({
    contentType: "application/json",
    body: "{}",
    headersDelayMilliseconds: 1_000,
  }));
  const trickle = startFixtureServer(() => ({
    contentType: "application/json",
    body: JSON.stringify({ data: [{ id: "a-model-name" }] }),
    pieceSize: 1,
    stallAfterPieces: 3,
  }));
  try {
    assertEquals(await discover(silent.address), { offered: false, reason: "unreachable" });
    const checked = checkModelAddress(trickle.address);
    const found = await discoverModels(
      checked,
      createFencedFetch({ address: checked, firstByteMilliseconds: 500, quietMilliseconds: 200 }),
      null,
    );
    assertEquals(found, { offered: false, reason: "unreachable" });
  } finally {
    await silent.close();
    await trickle.close();
  }
});

Deno.test("a reply past the byte cap is not a list, and the cap is the fence's", async () => {
  const server = startFixtureServer(() => ({
    contentType: "application/json",
    body: JSON.stringify({
      data: Array.from({ length: 2_000 }, (_, i) => ({ id: `m${i}`, pad: "x".repeat(200) })),
    }),
  }));
  try {
    const checked = checkModelAddress(server.address);
    const found = await discoverModels(
      checked,
      createFencedFetch({ address: checked, maxResponseBytes: 10_000 }),
      null,
    );
    assertEquals(found, { offered: false, reason: "not-protocol" });
  } finally {
    await server.close();
  }
});

Deno.test("a caller that stops a discovery ends it as unreachable, never a throw", async () => {
  const server = startFixtureServer(() => ({
    contentType: "application/json",
    body: "{}",
    headersDelayMilliseconds: 1_000,
  }));
  try {
    const checked = checkModelAddress(server.address);
    const stop = new AbortController();
    const asked = discoverModels(
      checked,
      createFencedFetch({ address: checked, firstByteMilliseconds: 5_000 }),
      null,
      "openai-compatible",
      stop.signal,
    );
    setTimeout(() => stop.abort(), 50);
    assertEquals(await asked, { offered: false, reason: "unreachable" });
  } finally {
    await server.close();
  }
});

Deno.test("the names a kind says cannot chat are left out of what it offers", async () => {
  // One list of chat, embedding, speech and image names, read with and without the filter.
  const body = JSON.stringify({
    data: [
      "gpt-5",
      "text-embedding-3-small",
      "whisper-1",
      "tts-1",
      "dall-e-3",
      "o4-mini",
      "omni-moderation-latest",
    ]
      .map((id) => ({ id })),
  });
  const server = startFixtureServer(() => ({ contentType: "application/json", body }));
  try {
    const checked = checkModelAddress(server.address);
    const fenced = createFencedFetch({ address: checked });
    const found = await discoverModels(
      checked,
      fenced,
      null,
      "openai-compatible",
      undefined,
      NOT_CHAT_NAMES,
    );
    assertEquals(found.offered && found.models, ["gpt-5", "o4-mini"]);
    const all = await discoverModels(checked, fenced, null);
    assertEquals(all.offered && all.models.length, 7, "no filter, every name");
  } finally {
    await server.close();
  }
});

Deno.test("a server that lists a different list on each call is read each time, and none is merged", async () => {
  let calls = 0;
  const server = startFixtureServer(() => ({
    contentType: "application/json",
    body: JSON.stringify({ data: [{ id: `model-${++calls}` }] }),
  }));
  try {
    assertEquals(namesOf(await discover(server.address)), ["model-1"]);
    assertEquals(namesOf(await discover(server.address)), ["model-2"]);
  } finally {
    await server.close();
  }
});

Deno.test("hidden characters, look-alikes and script-shaped names in a list are dropped, not drawn", async () => {
  const body = JSON.stringify({
    data: ["ok", "<script>alert(1)</script>", "\u043Dame", "a\u200Bb", "bidi\u202E", "caf\u00e9"]
      .map((id) => ({ id })),
  });
  const server = startFixtureServer(() => ({ contentType: "application/json", body }));
  try {
    const found = await discover(server.address);
    // A script-shaped name is plain visible text and is kept as text; only what cannot be seen
    // or looks like another name is dropped.
    assertEquals(found.offered && found.models, ["ok", "<script>alert(1)</script>"]);
  } finally {
    await server.close();
  }
});

Deno.test("a duplicate after the 500th name does not say the list was cut, and a name over 100 characters is dropped", () => {
  const data = Array.from({ length: MAX_DISCOVERED_MODELS }, (_, index) => ({ id: `m${index}` }));
  assertEquals(modelNamesOf({ data: [...data, { id: "m0" }] })?.truncated, false);
  assertEquals(modelNamesOf({ data: [...data, { id: "extra" }] })?.truncated, true);
  assertEquals(
    modelNamesOf({ data: [{ id: "a".repeat(100) }, { id: "a".repeat(101) }] })?.models.length,
    1,
  );
});

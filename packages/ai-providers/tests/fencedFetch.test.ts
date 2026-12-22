/**
 * @module
 * The fence (ADR-0530 decision 2, ADR-0213): the one host and port of the model entry, and
 * nothing else. Each refusal happens before anything leaves, and is named `model.fenced`.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { isNotoriousError } from "@notorious/validation/errors";
import { checkModelAddress } from "../src/addressRule.ts";
import { assertInsideFence, createFencedFetch } from "../src/fencedFetch.ts";
import { fixtureAnswer, startFixtureServer } from "./fixtureServer.ts";

/**
 * A fenced `fetch` over `address` whose underlying calls are counted.
 */
function counted(address: string) {
  const seen: string[] = [];
  const fenced = createFencedFetch({
    address: checkModelAddress(address),
    fetcher: (input, settings) => {
      seen.push(String(input));
      return fetch(input, settings);
    },
  });
  return { fenced, seen };
}

const OUTSIDE = [
  "http://127.0.0.2:11434/v1/chat/completions",
  "http://localhost:11434/v1/chat/completions",
  "http://127.0.0.1:11435/v1/chat/completions",
  "http://127.0.0.1/v1/chat/completions",
  "https://127.0.0.1:11434/v1/chat/completions",
  "https://example.com/",
  "http://169.254.169.254/latest/meta-data/",
  "http://user:pass@127.0.0.1:11434/v1/chat/completions",
  "ws://127.0.0.1:11434/",
  "file:///etc/passwd",
  "data:text/plain,hello",
  "not a url",
];

for (const target of OUTSIDE) {
  Deno.test(`the fence refuses ${target} before anything leaves`, async () => {
    const { fenced, seen } = counted("http://127.0.0.1:11434/v1");
    const error = await assertRejects(() => fenced(target));
    assert(isNotoriousError(error, "model.fenced"));
    assertEquals(seen, [], "nothing was sent");
  });
}

Deno.test("the fence takes the one address, as a string, a URL or a Request", async () => {
  const server = startFixtureServer(() => fixtureAnswer("openaiText.sse"));
  try {
    const { fenced, seen } = counted(server.address);
    const target = `${server.address}/chat/completions`;
    for (
      const input of [target, new URL(target), new Request(target, { method: "POST", body: "{}" })]
    ) {
      const response = await fenced(input, { method: "POST", body: "{}" });
      await response.body?.cancel();
    }
    assertEquals(seen.length, 3);
  } finally {
    await server.close();
  }
});

Deno.test("a redirect to another host is refused, and the other host sees nothing", async () => {
  const other = startFixtureServer(() => fixtureAnswer("openaiText.sse"));
  const server = startFixtureServer(() => ({
    status: 302,
    contentType: "text/plain",
    body: "",
    headers: { location: `${other.address}/chat/completions` },
  }));
  try {
    const { fenced } = counted(server.address);
    const error = await assertRejects(() =>
      fenced(`${server.address}/chat/completions`, { method: "POST", body: "{}" })
    );
    assert(isNotoriousError(error, "model.fenced"));
    assertEquals(other.requests.length, 0);
  } finally {
    await server.close();
    await other.close();
  }
});

Deno.test("a redirect to the same host is refused too: redirects are never followed", async () => {
  const server = startFixtureServer((request) =>
    request.path.endsWith("/again")
      ? { contentType: "text/plain", body: "reached" }
      : { status: 307, contentType: "text/plain", body: "", headers: { location: "/v1/again" } }
  );
  try {
    const { fenced } = counted(server.address);
    const error = await assertRejects(() =>
      fenced(`${server.address}/chat/completions`, { method: "POST", body: "{}" })
    );
    assert(isNotoriousError(error, "model.fenced"));
    assertEquals(server.requests.length, 1);
  } finally {
    await server.close();
  }
});

Deno.test("an IPv6 fence is the bracketed address and its one port, nothing near it", async () => {
  const { fenced, seen } = counted("http://[::1]:11434/v1");
  for (
    const target of [
      "http://[::1]:11435/v1/x",
      "http://[::2]:11434/v1/x",
      "http://[fe80::1]:11434/v1/x",
      "http://127.0.0.1:11434/v1/x",
    ]
  ) {
    const error = await assertRejects(() => fenced(target));
    assert(isNotoriousError(error, "model.fenced"), target);
  }
  assertEquals(seen, []);
  assertEquals(checkModelAddress("http://[::1]:11434/v1").fence, "[::1]:11434");
});

Deno.test("assertInsideFence accepts only the exact scheme, host and port", () => {
  const address = checkModelAddress("https://example.com:8443/v1");
  assertInsideFence(new URL("https://example.com:8443/v1/models"), address);
  for (
    const text of [
      "https://example.com/v1",
      "http://example.com:8443/v1",
      "https://example.org:8443/v1",
      "https://sub.example.com:8443/v1",
    ]
  ) {
    let refused = false;
    try {
      assertInsideFence(new URL(text), address);
    } catch (error) {
      refused = isNotoriousError(error, "model.fenced");
    }
    assert(refused, text);
  }
});

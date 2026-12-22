import { assertEquals } from "@std/assert";
import { allowedOrigin, judgeRequest, makeToken, sameToken } from "../access.ts";

const session = { port: 41000, token: makeToken() };
const request = (headers: Record<string, string>) =>
  new Request("http://127.0.0.1:41000/items", { headers });

Deno.test("access: tokens are 64 hex digits and differ", () => {
  const first = makeToken();
  assertEquals(/^[0-9a-f]{64}$/.test(first), true);
  assertEquals(first === makeToken(), false);
});

Deno.test("access: sameToken compares whole values and refuses missing or short ones", () => {
  assertEquals(sameToken("abc", "abc"), true);
  for (const given of [null, "", "ab", "abcd", "abd", "ABC"]) {
    assertEquals(sameToken("abc", given), false);
  }
});

Deno.test("access: a loopback page with the token is let through", () => {
  const ok = request({ host: "127.0.0.1:41000", origin: "http://127.0.0.1:47400" });
  assertEquals(judgeRequest(ok, session, session.token), null);
  const named = request({ host: "localhost:41000", origin: "http://localhost:6106" });
  assertEquals(judgeRequest(named, session, session.token), null);
});

Deno.test("access: hostile hosts, origins and tokens are refused, in that order", () => {
  const good = { host: "127.0.0.1:41000", origin: "http://127.0.0.1:6106" };
  // DNS rebinding: the page's name resolves to loopback but the host header is its own.
  assertEquals(
    judgeRequest(request({ ...good, host: "evil.example:41000" }), session, session.token),
    "host",
  );
  assertEquals(
    judgeRequest(request({ ...good, host: "127.0.0.1:41001" }), session, session.token),
    "host",
  );
  assertEquals(
    judgeRequest(
      request({ ...good, host: "127.0.0.1.evil.example:41000" }),
      session,
      session.token,
    ),
    "host",
  );
  for (
    const origin of [
      "https://evil.example",
      "http://127.0.0.1.evil.example:80",
      "http://evil.example:6106",
      "null",
      "http://127.0.0.1",
      "https://127.0.0.1:6106",
      "http://127.0.0.1:6106/path",
      "http://user@127.0.0.1:6106",
      "file://",
    ]
  ) {
    assertEquals(
      judgeRequest(request({ ...good, origin }), session, session.token),
      "origin",
      origin,
    );
  }
  // A request with no origin at all is not a page.
  assertEquals(judgeRequest(request({ host: good.host }), session, session.token), "origin");
  assertEquals(judgeRequest(request(good), session, null), "token");
  assertEquals(judgeRequest(request(good), session, "wrong"), "token");
  assertEquals(judgeRequest(request(good), session, session.token.toUpperCase()), "token");
});

Deno.test("access: the origin to answer is only ever a loopback origin", () => {
  assertEquals(
    allowedOrigin(request({ origin: "http://127.0.0.1:6106" })),
    "http://127.0.0.1:6106",
  );
  assertEquals(allowedOrigin(request({ origin: "http://evil.example" })), null);
  assertEquals(allowedOrigin(request({})), null);
});

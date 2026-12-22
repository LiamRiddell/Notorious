/**
 * The access token a request carries in `Authorization` (ADR-0361). The scheme's name is read in
 * any case, as RFC 9110 sets out, so a client whose settings say `bearer` is let in, and the token
 * itself is read exactly: printable characters only, at most 512 of them, with one space before it.
 */
import { assertEquals } from "@std/assert";
import { bearer } from "../src/http.ts";

/**
 * A request with `authorization` as its header, or none.
 */
function carrying(authorization: string | null): Request {
  const headers = authorization === null ? {} : { authorization };
  return new Request("http://127.0.0.1:47321/mcp", { method: "POST", headers });
}

Deno.test("bearer: the scheme is read in any case", () => {
  for (const scheme of ["Bearer", "bearer", "BEARER", "bEaReR"]) {
    assertEquals(bearer(carrying(`${scheme} notorious_abc`)), "notorious_abc");
  }
});

Deno.test("bearer: the token keeps its own case", () => {
  assertEquals(bearer(carrying("bearer Notorious_AbC")), "Notorious_AbC");
});

Deno.test("bearer: no header, another scheme, or a malformed header is no token", () => {
  assertEquals(bearer(carrying(null)), null);
  assertEquals(bearer(carrying("Basic dXNlcjpwYXNz")), null);
  assertEquals(bearer(carrying("Bearer")), null);
  assertEquals(bearer(carrying("Bearer ")), null);
  assertEquals(bearer(carrying("Bearernotorious_abc")), null);
  assertEquals(bearer(carrying("Bearer  notorious_abc")), null);
  assertEquals(bearer(carrying("Bearer notorious abc")), null);
  assertEquals(bearer(carrying("xBearer notorious_abc")), null);
});

Deno.test("bearer: a token over 512 characters is refused, and one of 512 is read", () => {
  assertEquals(bearer(carrying(`Bearer ${"a".repeat(512)}`)), "a".repeat(512));
  assertEquals(bearer(carrying(`Bearer ${"a".repeat(513)}`)), null);
});

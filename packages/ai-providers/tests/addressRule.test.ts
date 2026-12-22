/**
 * @module
 * The address rule of ADR-0530 decision 6, items 1 and 2: plain http only where it cannot leave
 * the network, https anywhere, no sign-in, no query, no look-alikes, and one `host:port` fence.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { isNotoriousError } from "@notorious/validation/errors";
import { checkModelAddress, isPrivateHost, MAX_MODEL_ADDRESS } from "../src/addressRule.ts";
import { effectiveKey } from "../src/providerKinds.ts";

const ACCEPTED: ReadonlyArray<readonly [string, string]> = [
  ["http://localhost:11434/v1", "localhost:11434"],
  ["http://localhost/v1", "localhost:80"],
  ["http://127.0.0.1:1234/v1", "127.0.0.1:1234"],
  ["http://127.5.6.7:8080/v1", "127.5.6.7:8080"],
  ["http://[::1]:8000/v1", "[::1]:8000"],
  ["http://10.0.0.5:11434/v1", "10.0.0.5:11434"],
  ["http://172.16.0.9:8080/v1", "172.16.0.9:8080"],
  ["http://172.31.255.254:8080/v1", "172.31.255.254:8080"],
  ["http://192.168.1.20:1234/v1", "192.168.1.20:1234"],
  ["http://169.254.10.10:1234/v1", "169.254.10.10:1234"],
  ["http://[fd12:3456::1]:8080/v1", "[fd12:3456::1]:8080"],
  ["http://[fe80::1]:8080/v1", "[fe80::1]:8080"],
  ["https://openrouter.ai/api/v1", "openrouter.ai:443"],
  ["https://example.com:8443/v1/", "example.com:8443"],
  ["https://8.8.8.8/v1", "8.8.8.8:443"],
];

for (const [address, fence] of ACCEPTED) {
  Deno.test(`address ${address} is accepted and fenced to ${fence}`, () => {
    assertEquals(checkModelAddress(address).fence, fence);
  });
}

const REFUSED: readonly string[] = [
  "",
  "   ",
  "localhost:11434/v1",
  "ftp://localhost/v1",
  "file:///etc/passwd",
  "javascript:alert(1)",
  "http://example.com/v1",
  "http://api.openai.com/v1",
  "http://my-laptop.local:11434/v1",
  "http://localhost.evil.com/v1",
  "http://foo.localhost/v1",
  "http://8.8.8.8/v1",
  "http://172.15.0.1/v1",
  "http://172.32.0.1/v1",
  "http://192.169.0.1/v1",
  "http://11.0.0.1/v1",
  "http://0.0.0.0:8080/v1",
  "http://[::ffff:8.8.8.8]/v1",
  "http://[2001:db8::1]/v1",
  "https://user:secret@example.com/v1",
  "https://example.com/v1?key=abc",
  "https://example.com/v1#frag",
  "https://xn--pple-43d.com/v1",
  "https://exаmple.com/v1",
  "https://example.com/v1‮",
  "https://example.com/ v1",
  "https://example.com/v1\n",
  "https://",
];

for (const address of REFUSED) {
  Deno.test(`address ${JSON.stringify(address).slice(0, 45)} is refused with a typed error`, () => {
    const error = assertThrows(() => checkModelAddress(address));
    assert(isNotoriousError(error, "model.address-refused"));
  });
}

Deno.test("an address past the longest is refused, and its text is not in the error", () => {
  const long = `https://example.com/${"a".repeat(MAX_MODEL_ADDRESS)}`;
  const error = assertThrows(() => checkModelAddress(long));
  assert(error instanceof Error && !error.message.includes("aaaa"));
});

Deno.test("an address is read once: the base has no trailing slash and the port is the scheme's own", () => {
  const checked = checkModelAddress("https://example.com/v1///");
  assertEquals(checked.base, "https://example.com/v1");
  assertEquals(checked.port, 443);
  assertEquals(checked.secure, true);
  assertEquals(checked.private, false);
  assertEquals(checkModelAddress("http://localhost/v1").port, 80);
});

Deno.test("numeric host tricks read as the address they are, then follow the same rule", () => {
  // The URL standard turns these into 127.0.0.1 and 8.8.8.8 before the rule sees them.
  assertEquals(checkModelAddress("http://2130706433:8080/v1").host, "127.0.0.1");
  assertEquals(checkModelAddress("http://0x7f.1:8080/v1").host, "127.0.0.1");
  assertThrows(() => checkModelAddress("http://134744072/v1"));
});

Deno.test("isPrivateHost: names other than localhost and odd shapes are not trusted", () => {
  for (const host of ["localhost", "127.0.0.1", "[::1]", "10.1.2.3", "[fc00::1]"]) {
    assert(isPrivateHost(host));
  }
  for (
    const host of [
      "",
      "Localhost.",
      "localhost.",
      "example.com",
      "10.1.2",
      "10.1.2.3.4",
      "[::]",
      "999.1.1.1",
      "[fe80]",
      "fe80::1",
    ]
  ) {
    assert(!isPrivateHost(host), host);
  }
});

Deno.test("a placeholder or empty key is no key, so no authorization header is built", () => {
  for (const key of [null, undefined, "", "  ", "ollama", "LM-Studio", "not-needed", "none"]) {
    assertEquals(effectiveKey(key), null);
  }
  assertEquals(effectiveKey(" sk-real "), "sk-real");
});

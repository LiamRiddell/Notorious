/**
 * @module
 * The address a link adapter hands to the system (ADR-0676): only a web page or an email address
 * in the form `readHref` keeps, as UTF-8 with one NUL at the end; everything else is refused
 * before any native call.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { ArgumentError } from "@notorious/validation/errors";
import { isOpenableAddress, LINK_REFUSED, linkAddressBytes } from "../module.ts";

Deno.test("link address: a web page or an email address is its UTF-8 bytes and one NUL", () => {
  for (
    const url of [
      "https://example.com/",
      "http://example.com/a?b=c#d",
      "mailto:sam@example.com",
      "mailto:sam@example.com?subject=Hello%20there",
    ]
  ) {
    assert(isOpenableAddress(url), url);
    const bytes = linkAddressBytes(url);
    assertEquals(bytes.at(-1), 0, "ends in one NUL");
    assertEquals(new TextDecoder().decode(bytes.subarray(0, -1)), url);
    assertEquals(bytes.indexOf(0), bytes.byteLength - 1, "and holds no other");
  }
});

Deno.test("link address: characters a shell would read stay characters, and nothing is added", () => {
  // The URL standard leaves these in a query as they are (a quote becomes %27); to a C string they are bytes, no more.
  const url = "https://example.com/a?x=1&y=2;z=$(touch%20/tmp/pwned)%27q%22`id`|cat";
  assert(isOpenableAddress(url), "a valid address, however it looks to a shell");
  assertEquals(new TextDecoder().decode(linkAddressBytes(url).subarray(0, -1)), url);
});

Deno.test("hostile: anything but a web page or an email address is refused by name", () => {
  // Schemes that run script, read a file, reach the app or are made up, and shapes that are no address.
  for (
    const url of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "data:text/html,<script>alert(1)</script>",
      "notorious://boards/01JABCDEFGHJKMNPQRSTVWXYZ0/blocks/n1",
      "ftp://example.com/",
      "tel:+15551234",
      "//example.com/",
      "/etc/passwd",
      "C:\\Windows\\notepad.exe",
      "https://example.com",
      "https://Example.com/",
      "https://user:secret@example.com/",
      "https://example.com/a b",
      "https://example.com/\n",
      "https://example.com/\0",
      "https://example.com/\0.evil",
      "https://exa\u200Bmple.com/",
      "https://\u0430pple.com/",
      "\u202Ehttps://example.com/",
      "https://example.com/" + "a".repeat(3_000),
      "",
      " ",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(isOpenableAddress(url), false, url.slice(0, 40));
    const refused = assertThrows(() => linkAddressBytes(url), ArgumentError, undefined, url);
    assertEquals(refused.message, LINK_REFUSED);
    assert(url.length < 12 || !refused.message.includes(url), "the refusal names no address");
  }
});

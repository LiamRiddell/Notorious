/**
 * @module
 * What a block may link to (#226, ADR-0119): web pages, email addresses and block links, kept
 * in their normal form with the host in ASCII; and everything else refused: `javascript:`,
 * `data:`, `file:`, names and passwords, hidden characters, 10 KB, and look-alike hosts shown
 * as punycode.
 */
import { assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { formatBlockLink, hrefSite, MAX_HREF, readHref } from "../module.ts";

Deno.test("href: web pages, email addresses and block links, in their normal form", () => {
  assertEquals(readHref("https://example.com"), "https://example.com/");
  assertEquals(readHref("  HTTP://Example.COM/a b?x=1#y \n"), undefined, "a space inside");
  assertEquals(readHref("HTTP://Example.COM/a?x=1#y"), "http://example.com/a?x=1#y");
  assertEquals(readHref("mailto:sam@example.com"), "mailto:sam@example.com");
  const link = formatBlockLink("01JABCDEFGHJKMNPQRSTVWXYZ0", ["n1"]);
  assertEquals(readHref(link), link);
  assertEquals(hrefSite("https://Example.com/x"), "example.com");
  assertEquals(hrefSite("mailto:sam@example.com"), undefined);
  assertEquals(hrefSite(link), undefined);
  // A look-alike host is kept, and shown, as punycode.
  assertEquals(readHref("https://\u0430pple.com"), "https://xn--pple-43d.com/");
  assertEquals(hrefSite("https://\u0430pple.com"), "xn--pple-43d.com");
  // As long as the limit, and no longer.
  const path = "a".repeat(MAX_HREF - "https://example.com/".length);
  assertEquals(readHref(`https://example.com/${path}`)?.length, MAX_HREF);
  assertEquals(readHref(`https://example.com/${path}a`), undefined);
});

Deno.test("hostile: other schemes, credentials, hidden characters and junk are refused", () => {
  // Each address no block may hold reads as no link.
  for (
    const text of [
      "javascript:alert(1)",
      "JavaScript:alert(1)",
      " javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///C:/Windows/system32",
      "vbscript:msgbox",
      "ftp://example.com",
      "https://user:pass@example.com",
      "https://user@example.com",
      "https:example.com",
      "https://",
      "mailto:",
      "mailto:nobody",
      "https://exa\u200Bmple.com",
      "https://example.com/\u202Egpj.exe",
      "https://example.com/\u0000",
      "notorious://boards/../blocks/n1",
      "notorious://anything",
      "example.com",
      "x".repeat(10_000),
      "",
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(readHref(text), undefined, text.slice(0, 60));
  }
  for (const value of [undefined, null, 5, {}, ["https://example.com"]]) {
    assertEquals(readHref(value), undefined);
    assertEquals(hrefSite(value), undefined);
  }
});

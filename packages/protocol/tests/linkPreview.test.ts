/**
 * @module
 * What a link preview may fetch and how a page's tags are read (ADR-0433): each refusal by name.
 * Only https on its default port to a public host is a preview address; every loopback, private,
 * link-local, metadata, shared, reserved and IPv6-wrapped address is no public peer; a page's tags
 * are read as plain capped text, and its picture's address is checked as a preview address too.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  decodeEntities,
  isPublicAddress,
  MAX_PREVIEW_ADDRESS,
  MAX_PREVIEW_DESCRIPTION,
  MAX_PREVIEW_TITLE,
  previewTarget,
  readPageTags,
} from "../src/linkPreview.ts";

Deno.test("preview target: https on its default port to a public host, the fragment dropped", () => {
  assertEquals(
    previewTarget("https://example.com/plan?q=1#top")?.href,
    "https://example.com/plan?q=1",
  );
  assertEquals(previewTarget("https://example.com:443/")?.href, "https://example.com/");
  assertEquals(previewTarget("https://93.184.216.34/")?.href, "https://93.184.216.34/");
  assertEquals(
    previewTarget("https://[2606:2800:220:1:248:1893:25c8:1946]/")?.hostname,
    "[2606:2800:220:1:248:1893:25c8:1946]",
  );
});

Deno.test("preview target: refuses every scheme but https, other ports and credentials", () => {
  for (
    const href of [
      "http://example.com/",
      "ftp://example.com/",
      "file:///c:/windows/win.ini",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "https://example.com:8443/",
      "https://example.com:80/",
      "https://user:pass@example.com/",
      "https://user@example.com/",
      "ws://example.com/",
    ]
  ) {
    assertEquals(previewTarget(href), null, href);
  }
});

Deno.test("preview target: refuses local names and inside addresses, however they are written", () => {
  for (
    const href of [
      "https://localhost/",
      "https://app.localhost/",
      "https://printer.local/",
      "https://db.internal/",
      "https://nas.lan/",
      "https://router.home.arpa/",
      "https://intranet/",
      "https://example.com./",
      // Every way of writing this computer's own address.
      "https://127.0.0.1/",
      "https://127.1/",
      "https://2130706433/",
      "https://0x7f000001/",
      "https://0177.0.0.1/",
      // The private, link-local, metadata and shared ranges.
      "https://10.0.0.5/",
      "https://172.16.4.2/",
      "https://192.168.1.1/",
      "https://169.254.169.254/latest/meta-data/",
      "https://100.64.0.1/",
      "https://0.0.0.0/",
      // IPv6, and IPv4 carried inside IPv6.
      "https://[::1]/",
      "https://[::]/",
      "https://[::ffff:127.0.0.1]/",
      "https://[::ffff:169.254.169.254]/",
      "https://[fd00:ec2::254]/",
      "https://[fe80::1]/",
      "https://[fc00::1]/",
      "https://[64:ff9b::a9fe:a9fe]/",
      "https://[2002:7f00:1::]/",
    ]
  ) {
    assertEquals(previewTarget(href), null, href);
  }
});

Deno.test("preview target: hostile values are no address, and nothing is touched", async () => {
  await expectPrototypeUntouched(() => {
    for (
      const value of [...PROTOTYPE_WORDS, "", " ", 7, null, undefined, {}, ["https://example.com"]]
    ) {
      assertEquals(previewTarget(value), null, String(value));
    }
  });
  assertEquals(previewTarget(`https://example.com/${"a".repeat(MAX_PREVIEW_ADDRESS)}`), null);
  // A look-alike host is a name like any other, read in its ASCII form.
  assertEquals(previewTarget("https://еxample.com/")?.hostname, "xn--xample-2of.com");
});

Deno.test("public address: only global addresses, every inside range refused", () => {
  for (
    const address of [
      "93.184.216.34",
      "8.8.8.8",
      "1.1.1.1",
      "2606:4700::1111",
      "2a00:1450:4001:81a::200e",
      "64:ff9b::808:808",
    ]
  ) {
    assert(isPublicAddress(address), address);
  }
  for (
    const address of [
      // IPv4 inside ranges.
      "127.0.0.1",
      "127.255.255.254",
      "10.1.2.3",
      "172.31.255.255",
      "192.168.0.1",
      "169.254.169.254",
      "100.100.100.100",
      "0.0.0.0",
      "224.0.0.1",
      "255.255.255.255",
      "192.0.2.1",
      "198.18.0.1",
      // IPv6 inside ranges and IPv4 wrapped in IPv6.
      "::1",
      "::",
      "::ffff:10.0.0.1",
      "::ffff:7f00:1",
      "fd00:ec2::254",
      "fe80::1",
      "fe80::1%eth0",
      "ff02::1",
      "2001:db8::1",
      "2001::1",
      "64:ff9b::7f00:1",
      "64:ff9b:1::808:808",
      "64:ff9b:0:0:0:1:808:808",
      "3fff::1",
      "3fff:fff:ffff::1",
      "2002:a00:1::",
      // Text that is no address is never public.
      "not an address",
      "1.2.3",
      "1.2.3.4.5",
      "01.2.3.4",
      "1.2.3.256",
      "::ffff:1.2.3.999",
      "1:2:3:4:5:6:7:8:9",
      "",
    ]
  ) {
    assertFalse(isPublicAddress(address), address);
  }
});

Deno.test("page tags: Open Graph first, then Twitter, then the page's own, each plain text", () => {
  const base = new URL("https://example.com/post/1");
  const html = `<html><head><title>Page title</title>
    <meta property="og:title" content="A &amp; B">
    <meta name="twitter:title" content="Not this">
    <meta name="description" content="The page&#39;s own words">
    <meta property="og:image" content="/pictures/cover.png">
  </head></html>`;
  assertEquals(readPageTags(html, base), {
    title: "A & B",
    description: "The page's own words",
    picture: "https://example.com/pictures/cover.png",
  });
  const plain = readPageTags("<title>  Only\n the title </title>", base);
  assertEquals(plain, { title: "Only the title", description: "", picture: null });
});

Deno.test("page tags: hostile pages stay text, capped, and a picture must be a preview address", () => {
  const base = new URL("https://example.com/");
  const script = readPageTags(
    `<meta property="og:title" content="<script>alert(1)</script>"><meta property="og:image" content="javascript:alert(1)">`,
    base,
  );
  assertEquals(script.title, "<script>alert(1)</script>", "kept as text, drawn as text");
  assertEquals(script.picture, null);
  for (
    const picture of [
      "http://cdn.example.com/a.png",
      "https://127.0.0.1/a.png",
      "https://169.254.169.254/x",
      "https://cdn.local/a.png",
    ]
  ) {
    assertEquals(
      readPageTags(`<meta property="og:image" content="${picture}">`, base).picture,
      null,
      picture,
    );
  }
  const long = readPageTags(
    `<meta property="og:title" content="${
      "t".repeat(5_000)
    }"><meta property="og:description" content="${"d".repeat(5_000)}">`,
    base,
  );
  assert(
    long.title.length <= MAX_PREVIEW_TITLE && long.description.length <= MAX_PREVIEW_DESCRIPTION,
  );
  const hidden = readPageTags(`<meta property="og:title" content="A\u202eB\u0000C">`, base);
  assertFalse(
    hidden.title.includes("\u202e") || hidden.title.includes("\u0000"),
    "no control or reordering marks",
  );
  // Hundreds of tags are read only so far; nothing past them counts.
  const many = `${"<meta name=x content=y>".repeat(300)}<meta property="og:title" content="late">`;
  assertEquals(readPageTags(many, base).title, "");
});

Deno.test("entities: named and numbered references read, anything else left, nothing past Unicode", () => {
  assertEquals(
    decodeEntities("&lt;b&gt; &quot;x&quot; &#x41;&#66; &unknown; &#xD800; &#9999999;"),
    '<b> "x" AB &unknown;  ',
  );
  assertEquals(decodeEntities("&constructor;&__proto__;"), "&constructor;&__proto__;");
});

Deno.test("page tags: a page built to make the tag reader backtrack is read at once", () => {
  const base = new URL("https://example.com/");
  // Unclosed quotes, endless attributes and a page of nothing but `<meta`, each 512 KB.
  for (
    const page of [
      `<meta content="${"a".repeat(500_000)}`,
      `<meta ${'a="b" '.repeat(80_000)}`,
      "<meta ".repeat(80_000),
      `<title>${"x".repeat(500_000)}`,
      // Review M2: `<title` over and over with no `>`.
      "<title".repeat(85_000),
      // Review L1: long runs of name letters with no `=` inside tags.
      `<meta ${"a".repeat(3_990)}>`.repeat(128),
    ]
  ) {
    const started = performance.now();
    readPageTags(page, base);
    assertFasterThan(performance.now() - started, 250, `read in ${performance.now() - started} ms`);
  }
});

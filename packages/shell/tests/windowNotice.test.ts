/**
 * The notice a window shows for a page that will not load (ADR-0664): the words are escaped, the
 * page allows no script, Try again goes only to this machine's own page address, and hostile
 * words (markup, control and direction characters, oversized text, too many lines) are cut and
 * never become markup.
 */
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  escapeHtml,
  MAX_NOTICE_LINE,
  MAX_NOTICE_LINES,
  noticePage,
  retryAddress,
  type WindowNotice,
} from "../src/windowNotice.ts";
import { HeadlessShell } from "../src/headless.ts";

const NOTICE: WindowNotice = {
  title: "Could not open",
  lines: ["Your work is safe.", "Try again."],
  retry: "Try again",
};
const ADDRESS = `http://127.0.0.1:34813/${"a".repeat(32)}`;

Deno.test("notice: shows the title, the lines and a Try again link to the window's own page", () => {
  const html = noticePage(NOTICE, ADDRESS);
  assertStringIncludes(html, "<h1>Could not open</h1>");
  assertStringIncludes(html, "<p>Your work is safe.</p>");
  assertStringIncludes(html, `<a href="${ADDRESS}" autofocus>Try again</a>`);
  assertStringIncludes(html, "default-src 'none'");
  assert(!html.includes("<script"), "no script");
  assertStringIncludes(html, "prefers-color-scheme:dark");
});

Deno.test("notice: an address that is not this machine's page server gets no link", () => {
  for (
    const address of [
      null,
      "https://example.com/" + "a".repeat(32),
      "http://127.0.0.1:1/",
      `http://127.0.0.1:99999999/${"a".repeat(32)}`,
      `javascript:alert(1)//${"a".repeat(32)}`,
      `http://127.0.0.1.evil.com:80/${"a".repeat(32)}`,
      `${ADDRESS}"onclick="x`,
      `data:text/html,x`,
    ]
  ) {
    assertEquals(retryAddress(address), null, String(address));
    assert(!noticePage(NOTICE, address).includes("<a "), `no link for ${address}`);
  }
  assertEquals(retryAddress(ADDRESS), ADDRESS);
});

Deno.test("notice: hostile words never become markup, and are cut", () => {
  const hostile: WindowNotice = {
    title: `<script>alert(1)</script>`,
    lines: [`"><img src=x onerror=alert(1)>`, "a\u202Eb\u0000c", "x".repeat(10_000)].concat(
      Array.from({ length: 20 }, (_, index) => `line ${index}`),
    ),
    retry: `</a><script>x</script>`,
  };
  const html = noticePage(hostile, ADDRESS);
  assert(!html.includes("<script>"));
  assert(!html.includes("<img"));
  assert(!html.includes("\u202E"));
  assert(!html.includes("\u0000"));
  assertEquals(html.split("<p>").length - 1, MAX_NOTICE_LINES);
  assert(!html.includes("x".repeat(MAX_NOTICE_LINE + 1)));
  assertEquals(escapeHtml(`&<>"'`), "&amp;&lt;&gt;&quot;&#39;");
});

Deno.test("notice: the headless window keeps the notices it was shown, and a closed one none", async () => {
  const shell = new HeadlessShell();
  const window = shell.openWindow({
    title: "T",
    width: 800,
    height: 600,
    html: "<!doctype html><p>x</p>",
  });
  window.showNotice(NOTICE);
  assertEquals(shell.windows[0]?.notices, [NOTICE]);
  window.close();
  await window.closed;
  window.showNotice(NOTICE);
  assertEquals(shell.windows[0]?.notices.length, 1);
});

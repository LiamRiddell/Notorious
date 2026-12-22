import { assert, assertEquals, assertThrows } from "@std/assert";
import { ArgumentError } from "@notorious/validation/errors";
import { injectOverlay, overlayScriptTag, widenPolicy } from "../inject.ts";
import { FEEDBACK_MARKER } from "../marker.ts";
import { makeToken } from "../access.ts";

const origin = "http://127.0.0.1:41000";
const page =
  `<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-aa' 'sha256-bb' 'sha256-cc'; connect-src http://127.0.0.1:47400"></head><body><div id="root"></div><script type="module">1</script></body></html>`;

Deno.test("inject: the policy gains the server for scripts and requests, nothing else", () => {
  const token = makeToken();
  const html = injectOverlay(page, origin, token);
  assert(html.includes(`script-src 'sha256-aa' 'sha256-bb' 'sha256-cc' ${origin}`));
  assert(html.includes(`connect-src http://127.0.0.1:47400 ${origin}`));
  assert(html.includes("default-src 'none'"), "the default stays closed");
  assert(html.includes("style-src 'unsafe-inline';"), "styles are untouched");
  // The script goes last in the body, after the app's own.
  assert(html.indexOf("<script src=") > html.indexOf('<script type="module">'));
  assert(html.includes(`overlay.js?token=${token}`));
  assert(html.includes(FEEDBACK_MARKER));
});

Deno.test("inject: a page with no policy gets the script alone, and one with no body gets it appended", () => {
  const token = makeToken();
  assert(injectOverlay("<p>no body</p>", origin, token).endsWith("</script>"));
  assert(injectOverlay("<body></body>", origin, token).includes("<script src="));
});

Deno.test("inject: a hostile origin or token never reaches the page", () => {
  const token = makeToken();
  for (
    const bad of [
      "http://evil.example:41000",
      "http://127.0.0.1:41000/x",
      'http://127.0.0.1:41000"><script>alert(1)</script>',
      "https://127.0.0.1:41000",
      "http://127.0.0.1.evil.example:41000",
      "",
    ]
  ) assertThrows(() => overlayScriptTag(bad, token), ArgumentError);
  for (const bad of ["", "short", `${token}"><script>`, "g".repeat(64), "A".repeat(64)]) {
    assertThrows(() => overlayScriptTag(origin, bad), ArgumentError);
  }
});

Deno.test("inject: widenPolicy leaves directives it was not asked about, and policies without them", () => {
  assertEquals(widenPolicy("default-src 'none'", origin, ["script-src"]), "default-src 'none'");
  assertEquals(
    widenPolicy("script-src a;img-src data:", origin, ["script-src"]),
    `script-src a ${origin};img-src data:`,
  );
  assertEquals(widenPolicy("", origin, ["script-src"]), "");
});

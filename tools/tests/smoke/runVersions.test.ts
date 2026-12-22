/**
 * @module
 * Tests for the versions the everyday run records (#1414): Windows' version is read from what
 * `ver` prints and nothing else, and the WebView2 runtime's from DevTools' answer through its
 * schema.
 */
import { assertEquals, assertRejects } from "@std/assert";
import { ValidationError } from "@notorious/validation";
import { TEXT_EDGES } from "#test-kit";
import { DevToolsSession } from "../../smoke/devTools.ts";
import { runVersions, windowsVersion } from "../../smoke/runVersions.ts";
import { fakeTransport } from "./fakeDevTools.ts";

Deno.test("run versions: Windows' version is the four numbers ver prints", () => {
  assertEquals(
    windowsVersion("\r\nMicrosoft Windows [Version 10.0.26200.9711]\r\n"),
    "10.0.26200.9711",
  );
  assertEquals(windowsVersion("Microsoft Windows [Version 6.1.7601]"), "6.1.7601");
});

Deno.test("run versions: anything else ver might print is unknown", () => {
  for (const printed of [...TEXT_EDGES, "[Version ]", "[Version 10.0.x]", "[Version 1.2.3.4.5]"]) {
    assertEquals(windowsVersion(printed), "unknown", printed.slice(0, 40));
  }
  assertEquals(windowsVersion(`${"x".repeat(2_000)}[Version 10.0.1.2]`), "unknown", "too far in");
});

Deno.test("run versions: a browser answer that is not a version is refused", async () => {
  const fake = fakeTransport((request) => [
    JSON.stringify({ id: request.id, result: { product: 42 } }),
  ]);
  await assertRejects(
    () => runVersions(new DevToolsSession(fake.transport, 1_000)),
    ValidationError,
  );
});

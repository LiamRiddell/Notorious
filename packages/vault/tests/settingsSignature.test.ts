/**
 * @module
 * The signature of the vault tree (#2290): it counts the takings in of other devices' changes, so
 * it costs nothing however many entries the tree holds and never moves for this device's own edits.
 */
import { assertEquals } from "@std/assert";
import { settingsSignature } from "../src/settingsSignature.ts";

Deno.test("settings signature: it is the count of takings in, as text", () => {
  assertEquals(settingsSignature({ treeLook: { taken: 0 } }), "0");
  assertEquals(settingsSignature({ treeLook: { taken: 12 } }), "12");
});

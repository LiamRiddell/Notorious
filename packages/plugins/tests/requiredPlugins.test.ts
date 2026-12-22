/**
 * @module
 * A plugin something open needs on (ADR-0362): it is on whatever the device's choice or the
 * developer's environment says, no switch turns it off while it is needed, the snapshot names it so
 * Labs shows it locked on, and it goes back to its own setting once it is no longer needed. Names
 * that are no plugin are left out.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { PluginHost } from "../module.ts";

Deno.test("a required plugin is on over the device's choice and the environment, and back after", () => {
  const host = new PluginHost({
    stored: new Map([["encryption", false]]),
    environment: new Map([["encryption", false]]),
  });
  assertFalse(host.isEnabled("encryption"));
  host.replaceRequired(["encryption"]);
  assert(host.isEnabled("encryption"), "an encrypted vault open turns it on");
  assert(host.isRequired("encryption"));
  assertEquals(host.snapshot().required, ["encryption"]);
  host.replaceRequired([]);
  assertFalse(host.isEnabled("encryption"), "and it goes back to what was chosen");
  assertEquals(host.snapshot().required, []);
});

Deno.test("no switch turns a required plugin off while it is needed", () => {
  const host = new PluginHost();
  host.replaceRequired(["encryption"]);
  assertFalse(host.set("encryption", false), "turning it off is refused");
  assert(host.isEnabled("encryption"));
  assert(host.set("encryption", true), "turning it on is a choice like any");
  host.replaceRequired([]);
  assert(host.isEnabled("encryption"), "the choice made meanwhile counts after");
});

Deno.test("a change to what is required tells the listeners once, and the same set tells nothing", () => {
  // Encryption ships on (ADR-0424); the device turned it off, so requiring it is a change.
  const host = new PluginHost({ stored: new Map([["encryption", false]]) });
  const heard: string[][] = [];
  host.onChange((change) => void heard.push([...change.changed]));
  host.replaceRequired(["encryption"]);
  host.replaceRequired(["encryption"]);
  assertEquals(heard, [["encryption"]]);
});

Deno.test("names that are no plugin are left out of what is required", () => {
  const host = new PluginHost();
  host.replaceRequired([...PROTOTYPE_WORDS, "<script>", "hologram"]);
  assertEquals(host.snapshot().required, []);
  for (const word of PROTOTYPE_WORDS) assertFalse(host.isRequired(word));
  assertEquals(Object.getPrototypeOf({}), Object.prototype);
});

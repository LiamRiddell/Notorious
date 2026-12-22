/**
 * @module
 * The parts plugins hand to a layer (ADR-0364): shown while their plugin is on and in the order
 * they were handed in, gone as it is turned off and back as it is turned on, at run time, with a
 * plugin that needs another following it. Hostile: ids that are no plugin's, prototype names, the
 * same part twice, a listener that throws and a part withdrawn while shown.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { PluginHost, type PluginId, type PluginPart, PluginParts } from "../module.ts";

/**
 * A part for the tests: its plugin and a name to tell it by.
 */
interface NamedPart extends PluginPart {
  readonly name: string;
}

function part(plugin: PluginId, name: string): NamedPart {
  return { plugin, name };
}

function names(parts: PluginParts<NamedPart>): string[] {
  return parts.shown.map((one) => one.name);
}

Deno.test("a part shows while its plugin is on, in the order parts were handed in", () => {
  // The developer switch opens the voting, which the public alpha holds back (ADR-0403).
  const host = new PluginHost({ stored: new Map([["timers", true]]), openUnreleased: true });
  const parts = new PluginParts<NamedPart>(host);
  parts.join([part("timers", "card"), part("voting", "bar"), part("timers", "menu")]);
  assertEquals(names(parts), ["card", "menu"]);
  host.set("voting", true);
  assertEquals(names(parts), ["card", "bar", "menu"]);
  host.set("timers", false);
  assertEquals(names(parts), ["bar"]);
  assertEquals(parts.all.length, 3, "a hidden part is still held");
});

Deno.test("the shown list is the same array until a part comes or goes, and listeners hear each change", () => {
  // Timers ship and start on (ADR-0424); this host starts with them off by the device's choice.
  const host = new PluginHost({ stored: new Map([["timers", false]]) });
  const parts = new PluginParts<NamedPart>(host);
  let heard = 0;
  const stop = parts.onChange(() => void (heard += 1));
  parts.join([part("timers", "card")]);
  const before = parts.shown;
  host.set("shapes", false);
  assert(parts.shown === before, "another plugin's switch changes nothing here");
  host.set("timers", true);
  assertEquals(heard, 1);
  assert(parts.shown !== before);
  const version = parts.version;
  host.set("timers", true);
  assertEquals(parts.version, version, "the same state again is no change");
  stop();
  host.set("timers", false);
  assertEquals(heard, 1, "a listener that stopped hears nothing");
});

Deno.test("a plugin that needs another shows its parts only while both are on", () => {
  const host = new PluginHost({ stored: new Map([["presentations", true], ["frames", false]]) });
  const parts = new PluginParts<NamedPart>(host);
  parts.join([part("presentations", "slides")]);
  assertEquals(names(parts), []);
  host.set("frames", true);
  assertEquals(names(parts), ["slides"]);
});

Deno.test("an id that is no plugin's is refused and counted, and the same part twice is kept once", () => {
  const host = new PluginHost({ everyPluginOn: true });
  const parts = new PluginParts<NamedPart>(host);
  const card = part("timers", "card");
  for (const word of [...PROTOTYPE_WORDS, ...TEXT_EDGES, "Timers", "timers "]) {
    const hostile: NamedPart = JSON.parse(JSON.stringify({ plugin: word, name: "hostile" }));
    parts.join([hostile]);
  }
  parts.join([card, card]);
  parts.join([card]);
  assertEquals(names(parts), ["card"]);
  assertEquals(parts.all.length, 1);
  assert(parts.refused >= PROTOTYPE_WORDS.length, String(parts.refused));
});

Deno.test("a listener that throws does not stop the others, and the host leaves the plugin off and says why", () => {
  const failed: string[] = [];
  const host = new PluginHost({ failed: (id) => void failed.push(id) });
  const parts = new PluginParts<NamedPart>(host);
  let heard = 0;
  parts.onChange(() => {
    throw new RangeError("a listener's own fault");
  });
  parts.onChange(() => void (heard += 1));
  parts.join([part("timers", "card")]);
  host.set("timers", true);
  assert(heard >= 1, "the second listener heard");
  assert(failed.includes("timers"), "the host was told");
  assert(host.failures.get("timers") instanceof RangeError);
});

Deno.test("withdrawing parts takes them out at once and they never come back", () => {
  const host = new PluginHost({ stored: new Map([["timers", true]]) });
  const parts = new PluginParts<NamedPart>(host);
  const withdraw = parts.join([part("timers", "card"), part("timers", "menu")]);
  assertEquals(names(parts), ["card", "menu"]);
  withdraw();
  assertEquals(names(parts), []);
  host.set("timers", false);
  host.set("timers", true);
  assertEquals(names(parts), []);
  assertEquals(parts.all, []);
  withdraw();
  assertEquals(parts.all, [], "withdrawing twice changes nothing");
});

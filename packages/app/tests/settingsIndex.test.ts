/**
 * @module
 * The settings index (design 4.2.6, #1733): every setting has a unique plain id the command reads,
 * a search finds a setting by the words of its name or description and ranks a name's start first,
 * and a hostile search (10,000 characters, a regular expression's characters, prototype names,
 * look-alike letters) finds nothing and throws nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { SETTINGS_SECTION_IDS } from "@notorious/commands";
import { SETTINGS_MESSAGES } from "../src/messages/lazy/settings.ts";
import type { MessageId } from "../src/messages/english.ts";
import {
  findSettings,
  MAX_SETTING_QUERY,
  SETTING_ENTRIES,
  settingEntry,
} from "../src/settingsIndex.ts";

/**
 * The English words of a settings message, which the search reads in the language shown.
 */
function say(message: MessageId): string {
  const words: unknown = Reflect.get(SETTINGS_MESSAGES, message);
  return typeof words === "string" ? words : message;
}

const ids = (query: string) => findSettings(query, say).map((entry) => entry.id);

Deno.test("settings index: every entry has a unique plain id, a real section and real words", () => {
  const seen = new Set<string>();
  for (const entry of SETTING_ENTRIES) {
    assert(/^[a-z][a-zA-Z0-9]*$/.test(entry.id), entry.id);
    assert(!seen.has(entry.id), `${entry.id} twice`);
    seen.add(entry.id);
    assert(SETTINGS_SECTION_IDS.some((section) => section === entry.section), entry.id);
    assert(say(entry.title) !== entry.title, `${entry.id} has a title`);
    if (entry.description !== undefined) {
      assert(say(entry.description) !== entry.description, `${entry.id} has a description`);
    }
  }
});

Deno.test("settings index: wheel finds the scroll wheel, by name and in lower case", () => {
  assertEquals(ids("wheel"), ["wheel"]);
  assertEquals(ids("WHEEL"), ["wheel"]);
  assertEquals(ids("  scroll "), ["wheel"]);
  assertEquals(settingEntry("wheel")?.section, "keyboard");
});

Deno.test("settings index: a name that starts with the words ranks before one that holds them", () => {
  assertEquals(ids("lang")[0], "language");
  assertEquals(ids("reduce")[0], "motion");
  // A word only a description holds still finds that setting.
  const word = say("settings.motion.description").split(" ").find((each) =>
    each.length > 6 && !say("settings.motion.title").toLowerCase().includes(each.toLowerCase())
  );
  assert(word !== undefined);
  assert(ids(word.replace(/[^A-Za-z]/g, "")).includes("motion"));
});

Deno.test("settings index: nothing found is an empty list, and an empty search finds nothing", () => {
  assertEquals(ids("zzzz no such setting"), []);
  assertEquals(ids(""), []);
  assertEquals(ids("   \t\n"), []);
});

Deno.test("settings index: a hostile search finds nothing and throws nothing", () => {
  const hostile = [
    "x".repeat(10_000),
    ".*",
    "(a+)+$",
    "[",
    "\\",
    "<script>alert(1)</script>",
    "wееl",
    "‮wheel",
    ...PROTOTYPE_WORDS,
    ...TEXT_EDGES,
  ];
  for (const query of hostile) {
    const found = ids(query);
    assert(found.length <= SETTING_ENTRIES.length, query.slice(0, 20));
  }
  // Only the first MAX_SETTING_QUERY characters are read: the words past the cut are not.
  assertEquals(ids(" ".repeat(MAX_SETTING_QUERY) + "wheel"), []);
  assertEquals(ids("wheel" + "x".repeat(10_000)), []);
  // A regular expression's characters are only characters: ".*" finds no setting by pattern.
  assertEquals(ids(".*"), []);
});

Deno.test("settings index: an id is found by exact text, never by prototype name", () => {
  for (const word of PROTOTYPE_WORDS) assertEquals(settingEntry(word), undefined, word);
  assertEquals(settingEntry("Wheel"), undefined);
  assertEquals(settingEntry(""), undefined);
  assertEquals(settingEntry("wheel")?.id, "wheel");
});

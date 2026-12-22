/**
 * @module
 * The plugins' own words (ADR-0401) held to the catalog's promises: every plugin's English reads
 * through the same checks a catalog file passes, no id is both the core's and a plugin's or two
 * plugins', the core's files never say a plugin's id, and each plugin's ids are said by its own
 * package. A plugin's words part says its words in the language shown, and a declaration made once
 * with `worded` follows the language. The composition's words come from `#plugin-words`, the test
 * tooling that hands them in, since the core never imports a plugin package.
 */
import { accent, inLanguage, PLUGIN_ENGLISH, PLUGIN_WORDS } from "#plugin-words";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { catalogOf, problemsInSource } from "@notorious/i18n";
import { ENGLISH } from "../src/messages/english.ts";
import { handInPluginWords, type PluginWordsSlice } from "../src/language.ts";
import { pluginWords } from "../src/plugins/pluginWords.ts";

const PACKAGES = new URL("../../", import.meta.url);

/**
 * Every TypeScript file under a folder, as text, by path relative to it.
 */
async function texts(folder: URL, prefix = ""): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory) {
      for (
        const [path, text] of await texts(
          new URL(`${entry.name}/`, folder),
          `${prefix}${entry.name}/`,
        )
      ) {
        out.set(path, text);
      }
    } else if (/\.tsx?$/.test(entry.name)) {
      out.set(`${prefix}${entry.name}`, await Deno.readTextFile(new URL(entry.name, folder)));
    }
  }
  return out;
}

/**
 * Whether `text` says `id` in any kind of quote.
 */
function says(text: string, id: string): boolean {
  return text.includes(`"${id}"`) || text.includes(`'${id}'`) || text.includes(`\`${id}\``);
}

Deno.test("every plugin's English reads as a catalog's would, with no id twice or the core's", () => {
  assert(PLUGIN_WORDS.length > 0);
  const seen = new Map<string, string>();
  for (const slice of PLUGIN_WORDS) {
    assertEquals(problemsInSource(catalogOf("en", slice.english)), [], slice.plugin);
    for (const id of Object.keys(slice.english)) {
      assert(!Object.hasOwn(ENGLISH, id), `${slice.plugin}'s ${id} is in the app's catalog too`);
      assertEquals(seen.get(id), undefined, `${id} is ${slice.plugin}'s and ${seen.get(id)}'s`);
      seen.set(id, slice.plugin);
    }
  }
  assertEquals(new Set(Object.keys(PLUGIN_ENGLISH)), new Set(seen.keys()));
});

Deno.test("the core's files never say a plugin's word, and each plugin's own package says each", async () => {
  const core = await texts(new URL("app/src/", PACKAGES));
  for (const slice of PLUGIN_WORDS) {
    const folder = `plugin-${
      slice.plugin.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
    }`;
    const own = [...(await texts(new URL(`${folder}/src/`, PACKAGES))).values()];
    for (const id of Object.keys(slice.english)) {
      for (const [file, text] of core) {
        assert(!says(text, id), `${file} says ${slice.plugin}'s ${id}`);
      }
      assert(own.some((text) => says(text, id)), `${folder} never says its ${id}`);
    }
  }
});

const STAND_IN = {
  plugin: "voting",
  english: {
    "standIn.vote": "Vote",
    "standIn.votes": "{count, plural, one {# vote} other {# votes}}",
  },
} as const satisfies PluginWordsSlice;

const SAYS = pluginWords<typeof STAND_IN>("voting");

Deno.test("a words part says its plugin's words in the language shown, and worded follows it", async () => {
  handInPluginWords([STAND_IN]);
  assertEquals(SAYS.plugin, "voting");
  assertEquals(SAYS.translate("standIn.vote"), "Vote");
  assertEquals(SAYS.translate("standIn.votes", { count: 1 }), "1 vote");
  const row = SAYS.worded<{ readonly label: string; readonly value: string }>("standIn.vote", {
    value: "vote",
  });
  assertEquals([row.label, row.value], ["Vote", "vote"]);
  assertEquals(await inLanguage("en-XA", () => row.label), accent("Vote"), "read when asked");
  assertEquals(
    await inLanguage("en-XA", () => SAYS.translate("standIn.votes", { count: 3 })),
    `3 ${accent("votes")}`,
  );
  const mirrored = await inLanguage("ar-XB", (page) => ({ page, label: row.label }));
  assertEquals([mirrored.page.direction, mirrored.label], ["rtl", accent("Vote")]);
  assertEquals(row.label, "Vote", "English again");
  assert(Object.isFrozen(row));
});

Deno.test("hostile: a words part given prototype names or hostile values answers text, never throws", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(typeof SAYS.translate("standIn.votes", { count: word }), "string", word);
    }
    assertEquals(
      SAYS.translate("standIn.votes", { count: Number.NaN }).length > 0,
      true,
      "a count that is not a number",
    );
  });
});

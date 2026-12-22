/**
 * @module
 * The English messages of the screens that are rarely open live in slices the second script
 * carries (ADR-0275). These tests hold the slices to their promises: the whole of English is the
 * core and the slices with no id twice, a slice's ids are said only by its owners, every owner
 * waits for its slice, the page's source loads a slice only from a second script that holds it, a
 * slice that is damaged or hostile is left out, and a screen shows ids rather than nothing when
 * the script cannot be had.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { catalogOf, createTranslator } from "@notorious/i18n";
import { readHost } from "../src/codemirror/secondScriptLoader.ts";
import {
  bringPluginWords,
  createAppTranslator,
  handInPluginWords,
  loadMessages,
  pluginWordsSlice,
} from "../src/language.ts";
import { CORE_MESSAGES } from "../src/messages/core.ts";
import { ENGLISH } from "../src/messages/english.ts";
import {
  LAZY_MESSAGES,
  PLUGIN_SLICE_OWNERS,
  SLICE_OWNERS,
  type SliceName,
} from "../src/messages/lazy.ts";
import { type LazyMessageSource, readSlices } from "../src/messages/lazyHost.ts";
import { lazyMessageSource as scripted } from "../src/messages/scriptedLazySource.ts";

const SOURCE = new URL("../src/", import.meta.url);

const NAMES = Object.keys(LAZY_MESSAGES).filter((name): name is SliceName =>
  Object.hasOwn(SLICE_OWNERS, name)
);

/**
 * Every TypeScript file under a folder, by path relative to it.
 */
async function sourceFiles(folder: URL, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for await (const entry of Deno.readDir(folder)) {
    if (entry.isDirectory) {
      out.push(...await sourceFiles(new URL(`${entry.name}/`, folder), `${prefix}${entry.name}/`));
    } else if (/\.tsx?$/.test(entry.name)) out.push(`${prefix}${entry.name}`);
  }
  return out;
}

Deno.test("English is the core and every slice, with no id in two places", () => {
  const ids = [
    ...Object.keys(CORE_MESSAGES),
    ...NAMES.flatMap((name) => Object.keys(LAZY_MESSAGES[name])),
  ];
  assertEquals(new Set(ids).size, ids.length, "an id written twice");
  assertEquals(new Set(Object.keys(ENGLISH)), new Set(ids), "english.ts joins all of them");
  assert(NAMES.length > 0);
});

/**
 * Whether `file` is one of `owners`: a file named, or any file under a folder named with a
 * trailing slash.
 */
function ownedBy(file: string, owners: readonly string[]): boolean {
  return owners.some((owner) => owner.endsWith("/") ? file.startsWith(owner) : file === owner);
}

Deno.test("a slice's ids are said only by the files that own it, and an owner waits for it", async () => {
  // Every source file but the messages themselves, with its text.
  const files = (await sourceFiles(SOURCE)).filter((file) => !file.startsWith("messages/"));
  const texts = new Map<string, string>();
  for (const file of files) texts.set(file, await Deno.readTextFile(new URL(file, SOURCE)));
  for (const name of NAMES) {
    const owners = SLICE_OWNERS[name];
    // Each owner names a file or folder that exists.
    for (const owner of owners) {
      assert(files.some((file) => ownedBy(file, [owner])), `${name}: owner ${owner} has no file`);
    }
    // No other file says an id of the slice, in any kind of quote.
    for (const id of Object.keys(LAZY_MESSAGES[name])) {
      for (const [file, text] of texts) {
        if (ownedBy(file, owners)) continue;
        assert(
          !text.includes(`"${id}"`) && !text.includes(`'${id}'`) && !text.includes(`\`${id}\``),
          `${file} says ${id}, which is in the ${name} slice that ${owners.join(", ")} wait for`,
        );
      }
    }
    // Some owner waits for this slice (WithMessages, or inSlice, the same wait), here or in a
    // plugin package that says the slice's ids.
    const waits = (text: string | undefined) => slicesWaitedFor(text ?? "").has(name);
    assert(
      files.some((file) => ownedBy(file, owners) && waits(texts.get(file))) ||
        (await pluginTexts(name)).some(waits),
      `no owner of ${name} waits for it with WithMessages`,
    );
  }
});

/**
 * The text of each plugin package file named as saying slice `name`'s ids.
 */
async function pluginTexts(name: SliceName): Promise<string[]> {
  const packages = new URL("../../", import.meta.url);
  const owners = PLUGIN_SLICE_OWNERS[name] ?? [];
  return await Promise.all(owners.map((owner) => Deno.readTextFile(new URL(owner, packages))));
}

/**
 * The slices a file waits for itself, with `inSlice` or `WithMessages`.
 */
function slicesWaitedFor(text: string): Set<string> {
  return new Set(
    [...text.matchAll(/(?:inSlice\(\s*|<WithMessages slice=)"([A-Za-z]+)"/g)].map((found) =>
      found[1] ?? ""
    ),
  );
}

/**
 * The slices a screen owns but does not wait for: a file that waits for any slice is a screen,
 * and a screen draws only the words of the slices it waits for (#1583). A file that waits for
 * none is drawn inside a screen and leans on that screen's wait.
 */
function slicesNotWaitedFor(text: string, owned: readonly string[]): string[] {
  const waited = slicesWaitedFor(text);
  return waited.size === 0 ? [] : owned.filter((slice) => !waited.has(slice));
}

Deno.test("a screen that waits for its words owns only the slices it waits for", async () => {
  // Each file named as an owner, with every slice it is named under.
  const owned = new Map<string, string[]>();
  for (const name of NAMES) {
    for (const owner of SLICE_OWNERS[name]) owned.set(owner, [...owned.get(owner) ?? [], name]);
  }
  for (const [owner, slices] of owned) {
    if (owner.endsWith("/")) continue;
    const text = await Deno.readTextFile(new URL(owner, SOURCE));
    assertEquals(slicesNotWaitedFor(text, slices), [], `${owner} says words it does not wait for`);
  }
});

Deno.test("the screen rule catches a screen that says a slice it does not wait for", () => {
  const screen = 'export const List = inSlice(\n  "agents",\n  Rows,\n);\n';
  assertEquals(slicesNotWaitedFor(screen, ["agents", "settings"]), ["settings"]);
  assertEquals(slicesNotWaitedFor(screen, ["agents"]), []);
  const both = `${screen}<WithMessages slice="settings">`;
  assertEquals(slicesNotWaitedFor(both, ["agents", "settings"]), []);
  assertEquals(slicesNotWaitedFor("translate('settings.title')", ["settings"]), [], "drawn inside");
  assertEquals(slicesNotWaitedFor('inSlice("vault", X)', ["settings"]), ["settings"]);
  const hostile = 'inSlice("__proto__", X) inSlice("constructor", Y)';
  assertEquals(slicesNotWaitedFor(hostile, ["settings", "__proto__"]), ["settings", "__proto__"]);
});

Deno.test("each plugin package file named as saying a slice's ids is a file, inside a plugin package", async () => {
  const packages = new URL("../../", import.meta.url);
  for (const [name, owners] of Object.entries(PLUGIN_SLICE_OWNERS)) {
    assert(Object.hasOwn(LAZY_MESSAGES, name), name);
    for (const owner of owners ?? []) {
      assert(/^plugin-[a-z][a-z0-9-]*\/src\//.test(owner), owner);
      assert((await Deno.stat(new URL(owner, packages))).isFile, owner);
    }
  }
});

Deno.test("the translator the app makes has every slice in hand here, and the page's has none", () => {
  const made = createAppTranslator(() => Promise.resolve(undefined));
  for (const name of NAMES) assert(made.provided(name), name);
  assertEquals(made.translate("settings.title"), "Settings");
  const none: LazyMessageSource = {
    inHand: () => ({}),
    load: () => Promise.reject(new Error("x")),
    plugins: () => ({}),
  };
  const page = createAppTranslator(() => Promise.resolve(undefined), none);
  for (const name of NAMES) assertEquals(page.provided(name), false);
  assertEquals(page.translate("settings.title"), "settings.title", "the id, never a crash");
  assertEquals(page.translate("boardMenu.board"), "Board", "the core is always there");
});

Deno.test("loadMessages provides a slice once it arrives, asks once, and tells why it failed", async () => {
  // A source that has nothing in hand and counts how often it is asked to load.
  let asked = 0;
  const source: LazyMessageSource = {
    inHand: () => ({}),
    load: () => {
      asked++;
      return Promise.resolve({ "settings.title": "Preferences" });
    },
    plugins: () => ({}),
  };
  const translator = createAppTranslator(() => Promise.resolve(undefined), source);
  let heard = 0;
  translator.subscribe(() => heard++);
  await loadMessages("settings", translator, source);
  assertEquals(translator.translate("settings.title"), "Preferences");
  assertEquals(heard, 1, "the screens draw again");
  await loadMessages("settings", translator, source);
  assertEquals(asked, 1, "a slice in hand is not asked for again");

  const refused: LazyMessageSource = {
    inHand: () => ({}),
    load: () => Promise.reject(new Error("refused")),
    plugins: () => ({}),
  };
  const fresh = createAppTranslator(() => Promise.resolve(undefined), refused);
  await assertRejects(() => loadMessages("settings", fresh, refused), Error, "refused");
  assertEquals(fresh.provided("settings"), false);
  assertEquals(fresh.translate("settings.title"), "settings.title");
});

Deno.test("the page's source answers nothing in hand and refuses a slice a second script lacks", async () => {
  // Under test the editor's libraries are the direct import, which carry no messages.
  assertEquals(scripted.inHand(), {});
  await assertRejects(() => scripted.load("settings"), Error, "no messages");
});

Deno.test("readSlices keeps well-formed slices and leaves out a damaged one whole", () => {
  assertEquals(readSlices({ a: { "x.y": "One" }, d: {} }), { a: { "x.y": "One" }, d: {} });
  const damaged = {
    number: { "x.y": 5 },
    notAnId: { "bad id": "text" },
    text: "text",
    nothing: null,
    list: ["x.y"],
    long: { "x.y": "a".repeat(5000) },
  };
  assertEquals(readSlices({ ...damaged, kept: { "x.y": "One" } }), { kept: { "x.y": "One" } });
  assertEquals(readSlices({ "Bad Name": { "x.y": "One" }, "1x": { "x.y": "One" } }), {});
  for (const value of [undefined, null, 0, "", true, [], ...TEXT_EDGES]) {
    assertEquals(readSlices(value), {}, String(value));
  }
  const given = { s: { "a.b": "Text" } };
  assert(Object.isFrozen(readSlices(given)));
  assertEquals(given, { s: { "a.b": "Text" } }, "reading never alters what it was given");
});

Deno.test("readSlices never lets a prototype word reach Object.prototype or become an inherited lookup", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const slice = JSON.stringify({ [word]: { "x.y": "t", [word]: "t" } });
      for (
        const given of [JSON.parse(slice), JSON.parse(`{"s": ${JSON.stringify({ [word]: "t" })}}`)]
      ) {
        const read = readSlices(given);
        assertEquals(Object.getPrototypeOf(read), Object.prototype, word);
        for (const name of Object.keys(read)) assert(Object.hasOwn(read, name), word);
      }
    }
  });
});

Deno.test("a catalog made from a slice reads like English", () => {
  const english = createTranslator({
    source: catalogOf("en", CORE_MESSAGES),
    load: () => Promise.resolve(undefined),
  });
  english.provide("settings", catalogOf("en", LAZY_MESSAGES.settings));
  assertEquals(english.translate("settings.back"), "Back");
});

Deno.test("readHost hands over the slices the second script carried, and none when it carried none or bad ones", () => {
  const libraries = {
    view: { EditorView: class {} },
    commands: { history() {} },
    parts: { hiddenCharacterMarkers() {}, noteSuggestions() {} },
  };
  assertEquals(readHost({ ...libraries, messages: LAZY_MESSAGES }).messages, LAZY_MESSAGES);
  assertEquals(readHost(libraries).messages, {}, "an older script, or one without messages");
  for (const messages of [null, 5, "text", [], { settings: 5 }, { "bad name": {} }]) {
    assertEquals(readHost({ ...libraries, messages }).messages, {}, String(messages));
  }
});

/**
 * A source with nothing in hand that loads every slice as `slice` and has `plugins` in hand once a
 * slice has loaded, as the page's second script has; `asked` counts the loads.
 */
function scriptedSource(
  plugins: Readonly<Record<string, Readonly<Record<string, string>>>>,
): LazyMessageSource & { readonly asked: () => number } {
  let loaded = 0;
  return {
    inHand: () => ({}),
    load: () => {
      loaded++;
      return Promise.resolve({ "settings.title": "Settings" });
    },
    plugins: () => loaded > 0 ? plugins : {},
    asked: () => loaded,
  };
}

const TIMER_WORDS = { "standIn.timer": "Timer", "standIn.left": "{time} left" };
const VOTE_WORDS = { "standIn.vote": "Vote" };

Deno.test("a slice that loads brings the shown plugins' words with it, and never a hidden one's (ADR-0401)", async () => {
  const source = scriptedSource({ timers: TIMER_WORDS, voting: VOTE_WORDS });
  const translator = createAppTranslator(() => Promise.resolve(undefined), source);
  // Nothing is brought before the second script arrives.
  bringPluginWords(translator, source, ["timers"]);
  assertEquals(translator.provided(pluginWordsSlice("timers")), false);
  assertEquals(translator.translate("standIn.timer"), "standIn.timer", "the id, never a crash");
  await loadMessages("settings", translator, source, ["timers"]);
  assertEquals(translator.translate("standIn.timer"), "Timer");
  assertEquals(translator.translate("standIn.left", { time: "1:00" }), "1:00 left");
  // Voting is off: its words came with the script but are not brought.
  assertEquals(translator.provided(pluginWordsSlice("voting")), false);
  assertEquals(translator.translate("standIn.vote"), "standIn.vote");
  // Turned on later, it is brought from what is in hand, with no second load.
  bringPluginWords(translator, source, ["timers", "voting"]);
  assertEquals(translator.translate("standIn.vote"), "Vote");
  assertEquals(source.asked(), 1);
});

Deno.test("a plugin's words are provided apart from the core's slice of the same name", () => {
  assert(pluginWordsSlice("templates") !== "templates", "the templates plugin and the slice");
  const translator = createAppTranslator(() => Promise.resolve(undefined));
  handInPluginWords([{ plugin: "templates", english: { "standIn.saved": "Saved" } }], translator);
  assert(translator.provided("templates"), "the core's slice is still its own");
  assert(translator.provided(pluginWordsSlice("templates")));
  assertEquals(translator.translate("standIn.saved"), "Saved");
  assertEquals(translator.translate("settings.title"), "Settings", "the core's words are kept");
});

Deno.test("hostile: a plugin with no words in hand, or prototype names wanted, brings nothing", async () => {
  await expectPrototypeUntouched(() => {
    const source = scriptedSource({ timers: TIMER_WORDS });
    const translator = createAppTranslator(() => Promise.resolve(undefined), source);
    bringPluginWords(translator, source, [...PROTOTYPE_WORDS, "voting", "", "x".repeat(5_000)]);
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(translator.provided(pluginWordsSlice(word)), false, word);
    }
    assertEquals(translator.translate("standIn.timer"), "standIn.timer");
  });
});

Deno.test("readHost hands over the plugins' words the second script carried, leaving out damaged ones", () => {
  const libraries = {
    view: { EditorView: class {} },
    commands: { history() {} },
    parts: { hiddenCharacterMarkers() {}, noteSuggestions() {} },
  };
  const pluginWords = { timers: TIMER_WORDS, voting: VOTE_WORDS };
  assertEquals(readHost({ ...libraries, pluginWords }).pluginWords, pluginWords);
  assertEquals(readHost(libraries).pluginWords, {}, "a script that carried none");
  const damaged = { timers: TIMER_WORDS, voting: { "standIn.vote": 5 } };
  assertEquals(readHost({ ...libraries, pluginWords: damaged }).pluginWords, {
    timers: TIMER_WORDS,
  });
  // A name that is not a plugin's id refuses the whole, as a slice's does.
  const misnamed = { timers: TIMER_WORDS, "bad name": VOTE_WORDS };
  assertEquals(readHost({ ...libraries, pluginWords: misnamed }).pluginWords, {});
  for (const words of [null, 5, "text", [], { timers: "x".repeat(10) }]) {
    assertEquals(readHost({ ...libraries, pluginWords: words }).pluginWords, {}, String(words));
  }
  assertEquals(scripted.plugins(), {}, "under test the scripted source has none in hand");
});

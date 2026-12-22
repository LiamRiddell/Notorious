/**
 * @module
 * The translator shows English at once, loads any other language lazily, falls back to English for
 * a message, a file or a language it lacks, and never throws or shows an error to the person.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  catalogOf,
  chooseLanguage,
  createTranslator,
  directionOf,
  type LanguageEntry,
  SHIPPED_LANGUAGES,
} from "../module.ts";

const FIXTURE = new URL("./fixtures/qaa.json", import.meta.url);

const ENGLISH = catalogOf("en", {
  "titleBar.home": "Home",
  "titleBar.boards": "{count, plural, one {# board} other {# boards}}",
  "titleBar.openNamed": "Open {name}",
  "titleBar.onlyEnglish": "Only in English",
});

const LANGUAGES: readonly LanguageEntry[] = [
  ...SHIPPED_LANGUAGES,
  { code: "qaa", name: "Test", direction: "ltr" },
  { code: "ar", name: "Arabic", direction: "rtl" },
];

/**
 * What `run` handed to the platform's `reportError`, which the page's watchdog hears: each
 * report is caught here, so none ends the test as an uncaught error.
 */
async function reported(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: Event) => {
    event.preventDefault();
    heard.push(event instanceof ErrorEvent ? event.error : event);
  };
  globalThis.addEventListener("error", listener);
  try {
    await run();
  } finally {
    globalThis.removeEventListener("error", listener);
  }
  return heard;
}

function translator(files: Record<string, string | Error> = {}) {
  const asked: string[] = [];
  const made = createTranslator({
    source: ENGLISH,
    languages: LANGUAGES,
    load: (language) => {
      asked.push(language);
      const file = files[language];
      if (file instanceof Error) return Promise.reject(file);
      return Promise.resolve(file);
    },
  });
  return { made, asked };
}

Deno.test("English shows at once, without loading anything", () => {
  const { made, asked } = translator();
  assertEquals(made.current, { language: "en", direction: "ltr" });
  assertEquals(made.translate("titleBar.home"), "Home");
  assertEquals(made.translate("titleBar.boards", { count: 1 }), "1 board");
  assertEquals(made.translate("titleBar.boards", { count: 3 }), "3 boards");
  assertEquals(made.translate("titleBar.openNamed", { name: "Plan" }), "Open Plan");
  assertEquals(asked, []);
});

Deno.test("another language loads once, lazily, and falls back to English message by message", async () => {
  const { made, asked } = translator({ qaa: await Deno.readTextFile(FIXTURE) });
  assertEquals(await made.use("qaa"), "qaa");
  assertEquals(made.translate("titleBar.home"), "Hoome");
  assertEquals(made.translate("titleBar.boards", { count: 2 }), "2 bóards");
  assertEquals(made.translate("titleBar.onlyEnglish"), "Only in English");
  await made.use("en");
  assertEquals(made.translate("titleBar.home"), "Home");
  await made.use("qaa");
  assertEquals(asked, ["qaa"]);
});

Deno.test("a missing, unreadable, refused or wrong file leaves English showing, with a reason", async () => {
  const wrong = JSON.stringify({ format: 1, language: "qaa", messages: { "titleBar.home": "x" } });
  const cases: Record<string, string | Error | undefined> = {
    qaa: undefined,
    ar: wrong,
  };
  for (const [language, file] of Object.entries(cases)) {
    const { made } = translator(file === undefined ? {} : { [language]: file });
    assertEquals(await made.use(language), "en");
    assertEquals(made.translate("titleBar.home"), "Home");
    assert(made.problem !== undefined, language);
  }
  const full = new Error("the disk is full");
  const { made } = translator({ qaa: full });
  // The load's failure is reported to the page's watchdog, never dropped.
  assertEquals(await reported(async () => assertEquals(await made.use("qaa"), "en")), [full]);
  assertEquals(made.problem, "could not be loaded");
  const truncated = translator({ qaa: '{"format":1,"language":"qaa","messages":{"titleBar.hom' });
  assertEquals(await truncated.made.use("qaa"), "en");
});

Deno.test("an unknown language, or text that is not one, shows English and is no error", async () => {
  const { made, asked } = translator();
  for (
    const language of [
      "xx",
      "klingon",
      "",
      "../etc/passwd",
      "en\u0000",
      ...TEXT_EDGES,
      ...PROTOTYPE_WORDS,
    ]
  ) {
    assertEquals(await made.use(language), "en", language);
    assertEquals(made.translate("titleBar.home"), "Home");
  }
  assertEquals(asked, []);
});

Deno.test("the calls work taken apart, as a hook takes subscribe and a menu takes translate", async () => {
  const { made } = translator();
  const { translate, use, subscribe } = made;
  const heard: string[] = [];
  const stop = subscribe(() => heard.push(made.current.language));
  assertEquals(translate("titleBar.home"), "Home");
  await use("en-XA");
  stop();
  assertEquals(heard, ["en-XA"]);
  assertEquals(translate("titleBar.home").length > "Home".length, true);
});

Deno.test("an id no catalog has is shown as the id; a hostile id is only a lookup", () => {
  const { made } = translator();
  assertEquals(made.translate("no.such.id"), "no.such.id");
  for (const word of PROTOTYPE_WORDS) assertEquals(made.translate(word), word);
  assertEquals(made.translate("titleBar.home", { count: "<b>" }), "Home");
});

Deno.test("the last language asked for wins, however the loads finish", async () => {
  const file = await Deno.readTextFile(FIXTURE);
  const releases: (() => void)[] = [];
  const made = createTranslator({
    source: ENGLISH,
    languages: LANGUAGES,
    load: (language) =>
      new Promise((resolve) => {
        releases.push(() => resolve(language === "qaa" ? file : undefined));
      }),
  });
  const first = made.use("qaa");
  const second = made.use("en");
  await second;
  for (const release of releases) release();
  await first;
  assertEquals(made.current.language, "en");
  assertEquals(made.translate("titleBar.home"), "Home");
});

Deno.test("listeners hear each change, and one that throws stops none", async () => {
  const { made } = translator({ qaa: await Deno.readTextFile(FIXTURE) });
  const heard: string[] = [];
  const bad = new Error("a bad listener");
  made.subscribe(() => {
    throw bad;
  });
  const stop = made.subscribe(() => heard.push(made.current.language));
  // Each time the bad listener throws, the failure is reported and the others still hear.
  assertEquals(await reported(() => made.use("qaa")), [bad]);
  stop();
  assertEquals(await reported(() => made.use("en")), [bad]);
  assertEquals(heard, ["qaa"]);
});

Deno.test("hostile: a value that throws as it is read shows the id, and the failure is reported", async () => {
  const { made } = translator();
  const hostile = new Error("a hostile value");
  const values = {
    get name(): string {
      throw hostile;
    },
  };
  let shown = "";
  assertEquals(await reported(() => shown = made.translate("titleBar.openNamed", values)), [
    hostile,
  ]);
  assertEquals(shown, "titleBar.openNamed");
  // A message that writes without trouble reports nothing.
  assertEquals(await reported(() => made.translate("titleBar.home")), []);
});

Deno.test("the pseudo languages show English accented and longer, and one is mirrored", async () => {
  const { made } = translator();
  assertEquals(await made.use("en-XA"), "en-XA");
  const accented = made.translate("titleBar.openNamed", { name: "Plan" });
  assert(accented.endsWith("Plan"), accented);
  assert(accented.length > "Open Plan".length);
  assert(accented.startsWith("Ö"), accented);
  assertEquals(made.current.direction, "ltr");
  assertEquals(await made.use("ar-XB"), "ar-XB");
  assertEquals(made.current.direction, "rtl");
  const mirrored = made.translate("titleBar.openNamed", { name: "Plan" });
  const [fsi, pdi] = [String.fromCodePoint(0x2068), String.fromCodePoint(0x2069)];
  assertEquals(mirrored, `ÖÖþééñ ${fsi}Plan${pdi}`);
  await made.use("en");
  assertEquals(made.translate("titleBar.home"), "Home");
});

Deno.test("the language to show follows the preference, the system, and falls back to English", () => {
  const available = ["en", "fr", "pt-BR", "ar"];
  assertEquals(chooseLanguage("auto", ["fr-CA", "en"], available), "fr");
  assertEquals(chooseLanguage("auto", ["pt-BR"], available), "pt-BR");
  assertEquals(chooseLanguage("auto", ["pt-PT"], available), "pt-BR");
  assertEquals(chooseLanguage("auto", ["ja", "ar-EG"], available), "ar");
  assertEquals(chooseLanguage("auto", ["ja"], available), "en");
  assertEquals(chooseLanguage("auto", [], available), "en");
  assertEquals(chooseLanguage(undefined, ["fr"], available), "fr");
  assertEquals(chooseLanguage("fr", ["ar"], available), "fr");
  assertEquals(chooseLanguage("FR", [], available), "fr");
  for (const unknown of ["xx", "", "fr\u0000", "аr", "../fr", 5, {}, null, "constructor"]) {
    assertEquals(chooseLanguage(unknown, ["fr"], available), unknown === null ? "fr" : "en");
  }
  assertEquals(chooseLanguage("auto", ["not a tag", "x".repeat(100), "fr"], available), "fr");
});

Deno.test("right-to-left languages are told by their primary subtag", () => {
  for (const code of ["ar", "ar-EG", "he", "fa", "ur", "yi", "ckb", "ar-XB", "AR"]) {
    assertEquals(directionOf(code), "rtl", code);
  }
  for (const code of ["en", "fr", "ja", "hi", "xx", "", "arx", "not a tag", "en-XA"]) {
    assertEquals(directionOf(code), "ltr", code);
  }
});

Deno.test("a provided slice answers ids the source lacks, tells the listeners, and keeps pseudo and other languages working", async () => {
  const { made } = translator({ qaa: await Deno.readTextFile(FIXTURE) });
  let heard = 0;
  made.subscribe(() => heard++);
  const before = made.current;
  assertEquals(made.translate("lazy.hello", { name: "Ada" }), "lazy.hello");
  assertEquals(made.provided("lazy"), false);
  made.provide("lazy", catalogOf("en", { "lazy.hello": "Hello {name}" }));
  assertEquals(made.provided("lazy"), true);
  assertEquals(heard, 1);
  assert(made.current !== before, "a new object, so a hook sees the change");
  assertEquals(made.current, before);
  assertEquals(made.translate("lazy.hello", { name: "Ada" }), "Hello Ada");
  // The source wins over a slice that repeats one of its ids; a slice replaced by name is replaced.
  made.provide("lazy", catalogOf("en", { "titleBar.home": "Slice", "lazy.hello": "Hi {name}" }));
  assertEquals(made.translate("titleBar.home"), "Home");
  assertEquals(made.translate("lazy.hello", { name: "Ada" }), "Hi Ada");
  await made.use("en-XA");
  const pseudo = made.translate("lazy.hello", { name: "Ada" });
  assert(pseudo.includes("Ada") && pseudo !== "Hi Ada", "the pseudo-language marks it");
  await made.use("qaa");
  assertEquals(made.translate("lazy.hello", { name: "Ada" }), "Hi Ada");
});

Deno.test("a slice with a hostile name or a bad message never breaks the translator", () => {
  const { made } = translator();
  for (const name of PROTOTYPE_WORDS) {
    made.provide(name, catalogOf("en", { "lazy.bad": "{n, plural, one {#} " }));
    assertEquals(made.provided(name), true);
  }
  assertEquals(made.translate("lazy.bad", { n: 1 }), "lazy.bad");
  assertEquals(made.provided("other"), false);
});

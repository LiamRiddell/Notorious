/**
 * @module
 * The page's language (ADR-0272): the `language` preference chooses among the languages the app
 * ships, `auto` follows the system, anything else is English; the page's `lang` and `dir` follow;
 * a catalog the shell cannot or will not give leaves English showing, never an error.
 */
import { assertEquals } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { PROTOTYPE_WORDS, TEXT_EDGES, VALUE_EDGES } from "#test-kit";
import { PREFERENCE_CHOICES } from "@notorious/protocol";
import { PSEUDO_LANGUAGES, SHIPPED_LANGUAGES } from "@notorious/i18n";
import {
  applyLanguage,
  appTranslator,
  boundCatalogLoader,
  CATALOG_BINDING,
  createAppTranslator,
  showLanguage,
  translate,
  useFormats,
  useTranslate,
} from "../src/language.ts";

function root() {
  return { documentElement: { lang: "", dir: "" } };
}

function noFiles() {
  return createAppTranslator(() => Promise.resolve(undefined));
}

Deno.test("the preference's choices are auto and each language the app ships", () => {
  const choices: readonly string[] = PREFERENCE_CHOICES.language;
  assertEquals([...choices], [
    "auto",
    ...SHIPPED_LANGUAGES.map((entry) => entry.code),
  ]);
  for (const pseudo of PSEUDO_LANGUAGES) {
    assertEquals(choices.includes(pseudo.code), false);
  }
});

Deno.test("applyLanguage: auto follows the system, a code is used, anything else is English", async () => {
  const cases: [unknown, readonly string[]][] = [
    ["auto", ["fr-CA", "en-GB"]],
    ["auto", []],
    [undefined, ["de"]],
    ["en", ["de"]],
    ["fr", ["de"]],
    ["en-XA", []],
    [null, []],
    [5, []],
    ...[...PROTOTYPE_WORDS, ...TEXT_EDGES].map((
      value,
    ): [unknown, readonly string[]] => [value, []]),
    ...VALUE_EDGES.map((value): [unknown, readonly string[]] => [value, []]),
  ];
  for (const [index, [preference, system]] of cases.entries()) {
    const page = root();
    const translator = noFiles();
    const shown = await applyLanguage(preference, translator, page, system);
    assertEquals(shown, "en", `case ${index}`);
    assertEquals(page.documentElement, { lang: "en", dir: "ltr" });
    assertEquals(translator.translate("settings.language.title"), "Language");
  }
});

Deno.test("showLanguage: the pseudo-languages set the page's direction", async () => {
  const page = root();
  const translator = noFiles();
  await showLanguage("ar-XB", translator, page);
  assertEquals(page.documentElement, { lang: "ar-XB", dir: "rtl" });
  await showLanguage("en-XA", translator, page);
  assertEquals(page.documentElement, { lang: "en-XA", dir: "ltr" });
  await showLanguage("en", translator, page);
  assertEquals(page.documentElement, { lang: "en", dir: "ltr" });
});

Deno.test("the loader asks only the shell's bound function, and takes only text", async () => {
  const asked: unknown[] = [];
  const scope = {
    bindings: {
      [CATALOG_BINDING]: (code: unknown) => {
        asked.push(code);
        return Promise.resolve(code === "xx" ? '{"format":1}' : 5);
      },
    },
  };
  const load = boundCatalogLoader(scope);
  assertEquals(await load("xx"), '{"format":1}');
  assertEquals(await load("yy"), undefined);
  assertEquals(await load("x".repeat(100)), undefined, "an over-long code is never asked");
  assertEquals(asked, ["xx", "yy"]);
  assertEquals(await boundCatalogLoader({})("fr"), undefined, "outside the app: no file");
  assertEquals(await boundCatalogLoader(undefined)("fr"), undefined);
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(await boundCatalogLoader({ bindings: {} })(word), undefined, word);
  }
});

Deno.test("a shell that fails to answer leaves English showing", async () => {
  const translator = createAppTranslator(boundCatalogLoader({
    bindings: { [CATALOG_BINDING]: () => Promise.reject(new Error("the shell is busy")) },
  }));
  assertEquals(await translator.use("fr"), "en");
  assertEquals(translator.translate("settings.language.title"), "Language");
});

Deno.test("the hooks and the plain function say English before any language is chosen", () => {
  assertEquals(translate("settings.language.title"), "Language");
  const html = renderToStaticMarkup(<Probe />);
  assertEquals(html, "<p>Language|1,234.5</p>");
  assertEquals(appTranslator.current.language, "en");
});

function Probe() {
  const say = useTranslate();
  const formats = useFormats();
  return <p>{say("settings.language.title")}|{formats.number(1234.5)}</p>;
}

/**
 * @module
 * Exports never depend on the language (#1057, ADR-0272): Markdown, CSV, JSON Canvas and the rest
 * write ISO dates, `.` decimals and English keys whatever language the app shows. The proof has two
 * halves. While a board is exported, every call that reads the system's or a language's locale
 * (`toLocaleString`, `localeCompare`, `Intl.NumberFormat` and the like) is replaced by one that
 * throws, so an export that used the locale at all would fail. And the files written while the
 * app shows English, German and the mirrored pseudo-language are identical, byte for byte, while
 * the formatting module does change its output for the same numbers and dates, so the test would
 * notice a language leaking in.
 */
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { catalogOf, createFormats, createTranslator, PSEUDO_LANGUAGES } from "@notorious/i18n";
import {
  type Block,
  EXPORT_FORMATS,
  type ExportBoard,
  exportBoard,
  type ExportFile,
} from "@notorious/model";

function block(fields: Partial<Block> & Pick<Block, "id" | "kind">): Block {
  return {
    x: 0,
    y: 0,
    w: 320,
    h: 200,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: {},
    ...fields,
  };
}

/**
 * A board with decimals, thousands, accents and a date-like text: what a locale would change.
 */
const BOARD: ExportBoard = {
  name: "Résumé 2026-10-24",
  blocks: [
    block({
      id: "note-1",
      kind: "note",
      title: "Budget",
      text: "rent = 1234567.891 GBP\nshare = rent / 3\nDue 2026-10-24",
      x: 1234.5,
      y: -40.25,
    }),
    block({ id: "sticky-1", kind: "sticky", title: "Été", text: "z ä a 10 2", x: 0.5 }),
  ],
  connectors: [],
  results: new Map([["note-1", [{ line: 0, text: "1,234,567.89 GBP", error: false }]]]),
};

type Patch = readonly [target: object, name: string];

const LOCALE_READERS: readonly Patch[] = [
  [Number.prototype, "toLocaleString"],
  [Date.prototype, "toLocaleString"],
  [Date.prototype, "toLocaleDateString"],
  [Date.prototype, "toLocaleTimeString"],
  [Array.prototype, "toLocaleString"],
  [String.prototype, "localeCompare"],
  [String.prototype, "toLocaleLowerCase"],
  [String.prototype, "toLocaleUpperCase"],
  [Intl, "NumberFormat"],
  [Intl, "DateTimeFormat"],
  [Intl, "Collator"],
  [Intl, "ListFormat"],
  [Intl, "PluralRules"],
  [Intl, "RelativeTimeFormat"],
];

/**
 * Runs `run` while every locale-reading call throws, and puts them back after.
 */
function withoutLocale<Result>(run: () => Result): Result {
  const saved = LOCALE_READERS.map(([target, name]) =>
    Reflect.getOwnPropertyDescriptor(target, name)
  );
  const refuse = () => {
    throw new Error("an export read the locale");
  };
  for (const [target, name] of LOCALE_READERS) {
    Reflect.defineProperty(target, name, { value: refuse, configurable: true, writable: true });
  }
  try {
    return run();
  } finally {
    LOCALE_READERS.forEach(([target, name], index) => {
      const original = saved[index];
      if (original !== undefined) Reflect.defineProperty(target, name, original);
    });
  }
}

function written(files: readonly ExportFile[]): string[] {
  return files.map((file) => `${file.name}\n${file.text}`);
}

Deno.test("exports read no locale at all, in any format", () => {
  for (const format of EXPORT_FORMATS) {
    const files = withoutLocale(() => exportBoard(BOARD, format));
    assert(files.length > 0, format);
  }
});

Deno.test("exports are the same bytes whatever language the app shows", async () => {
  const translator = createTranslator({
    source: catalogOf("en", { "a.b": "x" }),
    load: () => Promise.resolve(undefined),
  });
  const reference = new Map<string, string[]>();
  for (const language of ["en", "de", "ar", ...PSEUDO_LANGUAGES.map((entry) => entry.code)]) {
    await translator.use(language);
    for (const format of EXPORT_FORMATS) {
      const files = written(exportBoard(BOARD, format));
      const first = reference.get(format);
      if (first === undefined) reference.set(format, files);
      else assertEquals(files, first, `${format} under ${language}`);
    }
  }
});

Deno.test("the files hold ISO dates, dot decimals and English keys, which a locale would change", () => {
  const csv = written(exportBoard(BOARD, "csv")).join("\n");
  // English column keys, a dot for the decimal point, and the date as it was written.
  assert(csv.includes(`"id","x","y","width","height"`), csv);
  assert(csv.includes("rent = 1234567.891 GBP"), csv);
  assert(csv.includes("2026-10-24"), csv);
  const markdown = written(exportBoard(BOARD, "markdown")).join("\n");
  assert(markdown.includes("2026-10-24"));
  // The formatting module is what changes with the language, so the test above could tell.
  assertEquals(createFormats("en").number(1234.5), "1,234.5");
  assertEquals(createFormats("de").number(1234.5), "1.234,5");
  assertNotEquals(createFormats("en").date(Date.UTC(2026, 9, 24)), "2026-10-24");
});

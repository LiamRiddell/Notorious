/**
 * @module
 * Dates, times, numbers, units, lists and sort order go through one module and follow the language;
 * a value with no reading is a dash, never `NaN`, `Invalid Date` or a throw.
 */
import { assert, assertEquals } from "@std/assert";
import { NUMERIC_EDGES, TEXT_EDGES } from "#test-kit";
import { createFormats, NO_VALUE } from "../module.ts";

const WHEN = Date.UTC(2026, 9, 24, 15, 30, 0);
const UTC = { timeZone: "UTC" };

Deno.test("dates and times follow the language", () => {
  const english = createFormats("en", UTC);
  const german = createFormats("de", UTC);
  assertEquals(english.date(WHEN, "short"), "10/24/2026");
  assertEquals(german.date(WHEN, "short"), "24.10.2026");
  assertEquals(english.date(WHEN), "Oct 24, 2026");
  assertEquals(english.date(WHEN, "long"), "October 24, 2026");
  assert(english.date(WHEN, "full").includes("Saturday"));
  assert(german.date(WHEN, "full").includes("Samstag"));
  assert(english.time(WHEN).includes("3:30"));
  assert(german.time(WHEN).includes("15:30"));
  assert(english.dateTime(new Date(WHEN)).includes("Oct 24, 2026"));
});

Deno.test("a date and time can carry seconds, in the language's order, and a bad value is a dash", () => {
  const english = createFormats("en", UTC);
  const german = createFormats("de", UTC);
  assert(english.dateTime(WHEN, "medium", "medium").includes(":30:00"));
  assert(!english.dateTime(WHEN, "medium", "short").includes(":30:00"));
  assert(german.dateTime(WHEN, "medium", "medium").includes("15:30:00"));
  assert(english.dateTime(WHEN, "monthDay").startsWith("Oct 24"));
  assertEquals(english.dateTime(Number.NaN, "medium", "medium"), NO_VALUE);
  assertEquals(english.dateTime(Infinity, "long", "medium"), NO_VALUE);
});

Deno.test("each style keeps its own formatter: asked again, in any order, it writes the same", () => {
  const english = createFormats("en", UTC);
  const first = [
    english.date(WHEN, "short"),
    english.date(WHEN, "long"),
    english.time(WHEN, "medium"),
    english.time(WHEN),
    english.dateTime(WHEN, "medium", "medium"),
    english.dateTime(WHEN, "medium", "short"),
  ];
  // The same styles again, backwards, after thousands of writes: no style takes another's look.
  for (let at = 0; at < 10_000; at++) english.time(WHEN + at * 60_000);
  const again = [
    english.dateTime(WHEN, "medium", "short"),
    english.dateTime(WHEN, "medium", "medium"),
    english.time(WHEN),
    english.time(WHEN, "medium"),
    english.date(WHEN, "long"),
    english.date(WHEN, "short"),
  ].reverse();
  assertEquals(again, first);
  assertEquals(first[0], "10/24/2026");
  assertEquals(first[1], "October 24, 2026");
  assert(first[2]?.includes(":30:00"));
  // A zone is part of the formats it was made with, never shared with another language's.
  assert(createFormats("de", UTC).time(WHEN).includes("15:30"));
  assertEquals(english.time(Number.NaN), NO_VALUE);
});

Deno.test("hostile: a style name that is not one writes the language's plain form, never a throw", () => {
  const english = createFormats("en", UTC);
  for (const style of ["__proto__", "constructor", "toString", ""]) {
    const written = Reflect.apply(english.date, english, [WHEN, style]);
    assertEquals(typeof written, "string");
    assert(written !== "");
    assertEquals(Reflect.apply(english.date, english, [WHEN, style]), written);
  }
  assertEquals(english.date(WHEN, "short"), "10/24/2026");
});

Deno.test("the month and day alone follow the language, and a bad value is a dash", () => {
  assertEquals(createFormats("en", UTC).date(WHEN, "monthDay"), "Oct 24");
  assertEquals(createFormats("de", UTC).date(WHEN, "monthDay"), "24. Okt.");
  assertEquals(createFormats("en", UTC).date(Number.NaN, "monthDay"), NO_VALUE);
  assertEquals(createFormats("en", UTC).date(new Date("nope"), "monthDay"), NO_VALUE);
});

Deno.test("numbers, percents, money and units follow the language", () => {
  const english = createFormats("en");
  const german = createFormats("de");
  assertEquals(english.number(1234567.891, { maximumFractionDigits: 1 }), "1,234,567.9");
  assertEquals(german.number(1234567.891, { maximumFractionDigits: 1 }), "1.234.567,9");
  assertEquals(english.number(1234, { grouping: false }), "1234");
  assertEquals(english.percent(0.256), "25.6%");
  assertEquals(english.currency(1234.5, "GBP"), "£1,234.50");
  assert(german.currency(1234.5, "EUR").includes("1.234,50"));
  assertEquals(english.unit(12, "kilometer"), "12 km");
  assert(createFormats("de").unit(12, "kilometer", "long").includes("Kilometer"));
});

Deno.test("lists join as the language does", () => {
  assertEquals(createFormats("en").list(["a", "b", "c"]), "a, b, and c");
  assertEquals(createFormats("en").list(["a", "b"], "or"), "a or b");
  assertEquals(createFormats("de").list(["a", "b", "c"]), "a, b und c");
  assertEquals(createFormats("en").list([]), "");
  assertEquals(createFormats("en").list(["only"]), "only");
});

Deno.test("sorting follows the language and reads numbers by value", () => {
  const english = createFormats("en");
  assertEquals(english.sort(["board 10", "board 2", "Board 1"], (name) => name), [
    "Board 1",
    "board 2",
    "board 10",
  ]);
  assertEquals(createFormats("sv").sort(["z", "ä", "a", "å"], (name) => name), [
    "a",
    "z",
    "å",
    "ä",
  ]);
  assertEquals(createFormats("de").sort(["z", "ä", "a"], (name) => name), ["a", "ä", "z"]);
  const original = ["b", "a"];
  english.sort(original, (name) => name);
  assertEquals(original, ["b", "a"]);
});

Deno.test("hostile: a value with no reading is a dash, never NaN, Invalid Date or a throw", () => {
  const formats = createFormats("en", UTC);
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 8.64e15 + 1]) {
    assertEquals(formats.date(bad), NO_VALUE);
    assertEquals(formats.time(bad), NO_VALUE);
    assertEquals(formats.dateTime(bad), NO_VALUE);
  }
  assertEquals(formats.date(new Date("nonsense")), NO_VALUE);
  for (const bad of NUMERIC_EDGES.filter((value) => !Number.isFinite(value))) {
    assertEquals(formats.number(bad), NO_VALUE);
    assertEquals(formats.percent(bad), NO_VALUE);
    assertEquals(formats.currency(bad, "GBP"), NO_VALUE);
    assertEquals(formats.unit(bad, "meter"), NO_VALUE);
  }
  for (const value of NUMERIC_EDGES.filter(Number.isFinite)) {
    assert(!formats.number(value).includes("NaN"), String(value));
  }
});

Deno.test("hostile: a language, currency or unit that is not one falls back and never throws", () => {
  assertEquals(createFormats("not a language").language, "en");
  for (const text of TEXT_EDGES) {
    const formats = createFormats(text);
    assert(typeof formats.number(1) === "string");
    assertEquals(formats.currency(1, text), NO_VALUE);
    assert(typeof formats.unit(5, text) === "string");
    assert(typeof formats.compare(text, "a") === "number");
  }
  assertEquals(createFormats("en").unit(5, "parsecs"), "5 parsecs");
  assertEquals(createFormats("en").unit(5, "parsecs-and-more"), "5");
  assertEquals(createFormats("en").unit(5, "kilometer; DROP"), "5");
  assertEquals(createFormats("en").unit(5, "x".repeat(100_000)), "5");
  assertEquals(createFormats("en").currency(5, "pounds"), NO_VALUE);
  assertEquals(
    createFormats("en").list(Array.from({ length: 5_000 }, () => "a")).length < 5_000 * 4,
    true,
  );
});

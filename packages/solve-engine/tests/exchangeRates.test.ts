/**
 * The exchange rates' shape (exchangeRates.ts, ADR-0073): a set is read only when every part
 * of it is a real rate for a real currency on a real day, from the file and from the rates
 * service alike, and its age reads as a person writes a day.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  DAY_MS,
  MAX_RATES,
  ratesAreOld,
  ratesDayLabel,
  ratesFromFrankfurter,
  readExchangeRates,
} from "../module.ts";
import { NOW, ratesFetched } from "./ratesFixture.ts";

Deno.test("rates: a set as the core keeps it is read as it is", () => {
  const rates = ratesFetched();
  assertEquals(readExchangeRates(rates, NOW), rates);
  assertEquals(readExchangeRates(JSON.parse(JSON.stringify(rates)), NOW), rates);
});

Deno.test("rates: boundaries: the most currencies, the smallest rate, a leap day, tomorrow", () => {
  const many: Record<string, number> = {};
  for (let index = 0; index < MAX_RATES; index++) {
    const places = [Math.floor(index / 676), Math.floor(index / 26) % 26, index % 26];
    many[places.map((place) => String.fromCharCode(65 + place)).join("")] = 1 + index;
  }
  assert(readExchangeRates({ ...ratesFetched(), rates: many }, NOW) !== null);
  assertEquals(readExchangeRates({ ...ratesFetched(), rates: { ...many, ZZZ: 1 } }, NOW), null);
  assert(readExchangeRates({ ...ratesFetched(), rates: { USD: Number.MIN_VALUE } }, NOW));
  assert(readExchangeRates({ ...ratesFetched(), rates: {} }, NOW), "an empty set is a set");
  assert(readExchangeRates(ratesFetched(0, "2028-02-29"), Date.parse("2028-03-01")));
  // A clock a little behind the service's is not a hostile file; a day ahead of it is.
  assert(readExchangeRates(ratesFetched(-DAY_MS), NOW));
  assertEquals(readExchangeRates(ratesFetched(-DAY_MS - 1), NOW), null);
  assertEquals(readExchangeRates(ratesFetched(0, "2026-10-09"), NOW), null);
});

Deno.test("rates: hostile: a rate that is not a positive finite number is refused", () => {
  for (const rate of NUMERIC_EDGES) {
    const read = readExchangeRates({ ...ratesFetched(), rates: { USD: rate } }, NOW);
    assertEquals(read !== null, rate > 0 && rate <= 1e9 && Number.isFinite(rate), String(rate));
  }
  for (const rate of ["1.1", null, true, [1.1], { value: 1.1 }]) {
    assertEquals(readExchangeRates({ ...ratesFetched(), rates: { USD: rate } }, NOW), null);
  }
});

Deno.test("rates: hostile: a code that is not three capitals is refused, prototype names too", async () => {
  await expectPrototypeUntouched(() => {
    const codes = [...PROTOTYPE_WORDS, "usd", "US", "USDT", "U$D", "аBC", "US​D", ""];
    for (const code of codes) {
      const read = readExchangeRates({ ...ratesFetched(), rates: { [code]: 1 } }, NOW);
      assertEquals(read, null, code);
      assertEquals(readExchangeRates({ ...ratesFetched(), base: code }, NOW), null, code);
    }
    const smuggled = JSON.parse(
      `{"format":1,"base":"EUR","day":"2026-10-06","fetchedAt":${NOW},` +
        `"rates":{"__proto__":{"polluted":true},"USD":1.1}}`,
    );
    assertEquals(readExchangeRates(smuggled, NOW), null);
  });
});

Deno.test("rates: hostile: a file of the wrong shape, format or day is refused", () => {
  const wrong: unknown[] = [
    ...VALUE_EDGES,
    { ...ratesFetched(), format: 2 },
    { ...ratesFetched(), format: "1" },
    { ...ratesFetched(), day: "2026-02-30" },
    { ...ratesFetched(), day: "2026-13-01" },
    { ...ratesFetched(), day: "06/10/2026" },
    { ...ratesFetched(), day: "2026-10-06T00:00:00Z" },
    { ...ratesFetched(), fetchedAt: -1 },
    { ...ratesFetched(), fetchedAt: 1.5 },
    { ...ratesFetched(), fetchedAt: Number.NaN },
    { ...ratesFetched(), extra: "<script>alert(1)</script>" },
    { format: 1, base: "EUR", day: "2026-10-06", fetchedAt: NOW },
  ];
  for (const [index, value] of wrong.entries()) {
    assertEquals(readExchangeRates(value, NOW), null, `case ${index}`);
  }
});

Deno.test("rates: the rates service's latest answer is read, stamped with when it came", () => {
  const answer = {
    amount: 1.0,
    base: "EUR",
    date: "2026-10-06",
    rates: { USD: 1.1, GBP: 0.85, JPY: 160 },
  };
  assertEquals(ratesFromFrankfurter(answer, NOW), ratesFetched());
  // Fields the service adds later are let be.
  assertEquals(ratesFromFrankfurter({ ...answer, note: "new" }, NOW), ratesFetched());
  for (
    const [index, wrong] of [
      { ...answer, amount: 100 },
      { ...answer, rates: { USD: -1 } },
      { ...answer, date: "yesterday" },
      { base: "EUR", date: "2026-10-06" },
      [{ date: "2026-10-06", base: "EUR", quote: "USD", rate: 1.1 }],
      ...VALUE_EDGES,
    ].entries()
  ) {
    assertEquals(ratesFromFrankfurter(wrong, NOW), null, `case ${index}`);
  }
});

Deno.test("rates: rates are old a day after they were fetched, and say which day they are", () => {
  assertEquals(ratesAreOld(ratesFetched(DAY_MS), NOW), false);
  assertEquals(ratesAreOld(ratesFetched(DAY_MS + 1), NOW), true);
  assertEquals(ratesAreOld(ratesFetched(-DAY_MS), NOW), false);
  assertEquals(ratesDayLabel(ratesFetched(), NOW), "Oct 6");
  assertEquals(ratesDayLabel(ratesFetched(0, "2025-12-31"), NOW), "Dec 31, 2025");
  assertEquals(ratesDayLabel(ratesFetched(0, "2026-01-01"), NOW), "Jan 1");
  assertEquals(ratesDayLabel(ratesFetched(0, "2028-02-29"), NOW), "Feb 29, 2028");
});

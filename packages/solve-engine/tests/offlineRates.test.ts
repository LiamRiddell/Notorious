/**
 * Converting money in a note without the network (evaluate.ts, rateBook.ts, solveMessages.ts;
 * ADR-0073, #408): a conversion answers from the rates the core handed the worker, says which
 * day they are from once they are more than a day old, and says why in plain words when there
 * are none. Nothing waits on a request that can never be made.
 */
import { assert, assertEquals } from "@std/assert";
import { assertFasterThan, expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  EngineCache,
  evaluateNote,
  handleSolveMessage,
  makeEngine,
  offlineMessage,
  PRIME_EVERY_MS,
  RateBook,
  type SolveReply,
} from "../engine.ts";
import { DAY_MS, type ExchangeRates, NO_RATES } from "../module.ts";
import { NOW, ratesFetched } from "./ratesFixture.ts";

/**
 * The note every test works out: a conversion, one through a line above, a past day's rate,
 * a currency the reference rates lack, and a sum that needs no rate.
 */
const NOTE = [
  "$100 in GBP",
  "x = 100 EUR in USD",
  "x * 2",
  "100 USD in GBP on 2024-01-15",
  "1 BTC in USD",
  "£10 + £5",
].join("\n");

/**
 * The note's results with `rates` (none when null) and exchange rates on or off, as of `now`.
 */
function resultsWith(
  rates: ExchangeRates | null,
  allowed: boolean,
  now = NOW,
  unavailable = false,
): string[] {
  const engine = makeEngine();
  const book = new RateBook();
  book.set({ rates, allowed, ...(unavailable ? { unavailable } : {}) });
  try {
    return evaluateNote(engine, NOTE, book, now).map((line) => `${line.line}: ${line.text}`);
  } finally {
    // The engine's table of rates is the whole thread's: leave it empty for the next test.
    book.set(NO_RATES);
    book.prime();
    engine.clear();
  }
}

Deno.test("offline rates: with no rates and exchange rates off, a conversion says how to turn them on", () => {
  assertEquals(resultsWith(null, false), [
    "0: No exchange rates yet: turn on exchange rates in Settings",
    "1: No exchange rates yet: turn on exchange rates in Settings",
    "2: No exchange rates yet: turn on exchange rates in Settings",
    "3: Live data is not available in notes",
    "4: No exchange rates yet: turn on exchange rates in Settings",
    "5: £15.00",
  ]);
});

Deno.test("offline rates: with Numbers held back, a conversion without rates names no setting, whatever the stored switch says", () => {
  const held =
    "No exchange rates yet: conversions need them and they are not available in this version";
  for (const allowed of [false, true]) {
    const lines = resultsWith(null, allowed, NOW, true);
    assertEquals(lines[0], `0: ${held}`, `switch ${allowed}`);
    assertEquals(lines[3], "3: Live data is not available in notes");
    assertEquals(lines[5], "5: £15.00");
    assert(lines.every((line) => !line.includes("Settings")), "no line points at Settings");
  }
});

Deno.test("offline rates: with Numbers held back, kept rates still convert and a stale answer says its day", () => {
  assertEquals(
    resultsWith(ratesFetched(DAY_MS + 1), false, NOW, true)[0],
    "0: £77.27 (rates from Oct 6)",
  );
  assertEquals(resultsWith(ratesFetched(DAY_MS), false, NOW, true)[0], "0: £77.27");
  // A pair the kept rates lack keeps its own words.
  assertEquals(
    resultsWith(ratesFetched(DAY_MS), false, NOW, true)[4],
    "4: No saved rate for BTC to USD",
  );
});

Deno.test("offline rates: with no rates yet and exchange rates on, a conversion says they are coming", () => {
  assertEquals(
    resultsWith(null, true)[0],
    "0: No exchange rates yet: they download when this computer is online",
  );
});

Deno.test("offline rates: with fresh rates, a conversion answers from them and says nothing more", () => {
  assertEquals(resultsWith(ratesFetched(DAY_MS), true), [
    "0: £77.27",
    "1: $110.00",
    "2: $220.00",
    "3: Live data is not available in notes",
    "4: No saved rate for BTC to USD",
    "5: £15.00",
  ]);
});

Deno.test("offline rates: with rates more than a day old, an answer through them says their day", () => {
  assertEquals(resultsWith(ratesFetched(DAY_MS + 1), true), [
    "0: £77.27 (rates from Oct 6)",
    "1: $110.00 (rates from Oct 6)",
    "2: $220.00 (rates from Oct 6)",
    "3: Live data is not available in notes",
    "4: No saved rate for BTC to USD",
    "5: £15.00",
  ]);
  // Rates turned off later still convert: the person allowed the fetch, not each answer.
  assertEquals(
    resultsWith(ratesFetched(5 * DAY_MS, "2025-12-31"), false)[0],
    "0: £77.27 (rates from Dec 31, 2025)",
  );
});

Deno.test("offline rates: an engine outside a worker answers at once, never waiting on a request", () => {
  const engine = makeEngine();
  const started = performance.now();
  const lines = evaluateNote(
    engine,
    "$100 in GBP\nweather in London\n100 USD in EUR on 2024-01-15",
    new RateBook(),
  );
  engine.clear();
  assertFasterThan(performance.now() - started, 5_000, "the time limit");
  assertEquals(lines.map((line) => line.error), [true, true, true]);
  assert(lines.every((line) => !line.text.includes("network.enabled")), "no setting names");
});

Deno.test("offline rates: the engine's own words about the network are never shown", () => {
  const engineWords = "No exchange rate for USD to GBP: live data is switched off for this " +
    "engine (network.enabled is false)";
  assertEquals(
    offlineMessage(engineWords, NO_RATES),
    "No exchange rates yet: turn on exchange rates in Settings",
  );
  assertEquals(
    offlineMessage(engineWords, { rates: ratesFetched(), allowed: false }),
    "No saved rate for USD to GBP",
  );
  for (const words of ["", "network.enabled", "No exchange rate for <script> to x", "‮"]) {
    assertEquals(offlineMessage(words, NO_RATES), "Live data is not available in notes");
  }
});

Deno.test("offline rates: the book puts its rates back before the engine's window closes", () => {
  const engine = makeEngine();
  const book = new RateBook();
  try {
    book.set({ rates: ratesFetched(), allowed: true });
    book.prime(NOW);
    assertEquals(evaluateNote(engine, "$100 in GBP", book, NOW)[0]?.text, "£77.27");
    // Set to none, the engine's table is emptied: nothing converts through the old set.
    book.set(NO_RATES);
    assertEquals(evaluateNote(engine, "$100 in GBP", book, NOW)[0]?.error, true);
    // A clock that ran back, or past the window, puts the rates there again.
    book.set({ rates: ratesFetched(), allowed: true });
    book.prime(NOW + PRIME_EVERY_MS);
    book.prime(NOW);
    assertEquals(evaluateNote(engine, "$100 in GBP", book, NOW)[0]?.text, "£77.27");
  } finally {
    book.set(NO_RATES);
    book.prime();
    engine.clear();
  }
});

/**
 * Sends one message to a worker's handler and answers what it posted.
 */
function sent(cache: EngineCache, message: unknown): SolveReply[] {
  const replies: SolveReply[] = [];
  handleSolveMessage(cache, message, (reply) => replies.push(reply));
  return replies;
}

Deno.test("offline rates: the worker takes rates from the core and converts with them", () => {
  const cache = new EngineCache();
  const rates = { ...ratesFetched(), fetchedAt: Date.now() };
  assertEquals(sent(cache, { type: "solve.rates", id: 1, rates, allowed: true }), [
    { type: "solve.rates.set", id: 1 },
  ]);
  const [reply] = sent(cache, { type: "solve.evaluate", id: 2, note: "n1", text: "$100 in GBP" });
  assertEquals(reply?.type === "solve.result" ? reply.lines[0]?.text : null, "£77.27");
  // Taken away again, the same note says why it has no answer.
  sent(cache, { type: "solve.rates", id: 3, rates: null, allowed: false });
  const [after] = sent(cache, { type: "solve.evaluate", id: 4, note: "n1", text: "$100 in GBP" });
  assertEquals(
    after?.type === "solve.result" ? after.lines[0]?.text : null,
    "No exchange rates yet: turn on exchange rates in Settings",
  );
  cache.rates.prime();
});

Deno.test("offline rates: a worker told the rates are unavailable says so, and refuses an unavailable that is no boolean", () => {
  const cache = new EngineCache();
  sent(cache, { type: "solve.rates", id: 1, rates: null, allowed: false, unavailable: true });
  const [held] = sent(cache, { type: "solve.evaluate", id: 2, note: "n1", text: "$100 in GBP" });
  assertEquals(
    held?.type === "solve.result" ? held.lines[0]?.text : null,
    "No exchange rates yet: conversions need them and they are not available in this version",
  );
  for (const bad of ["yes", 1, null, {}]) {
    const message = { type: "solve.rates", id: 3, rates: null, allowed: false, unavailable: bad };
    assertEquals(sent(cache, message).map((reply) => reply.type), ["error"]);
  }
  // Told again without it, the note points at the setting once more.
  sent(cache, { type: "solve.rates", id: 4, rates: null, allowed: false });
  const [shown] = sent(cache, { type: "solve.evaluate", id: 5, note: "n1", text: "$100 in GBP" });
  assertEquals(
    shown?.type === "solve.result" ? shown.lines[0]?.text : null,
    "No exchange rates yet: turn on exchange rates in Settings",
  );
  cache.rates.set(NO_RATES);
  cache.rates.prime();
});

Deno.test("offline rates: hostile rates sent to a worker are refused and leave its rates as they were", async () => {
  // A worker holding good rates, then sent one bad message after another.
  const cache = new EngineCache();
  const good = { ...ratesFetched(), fetchedAt: Date.now() };
  sent(cache, { type: "solve.rates", id: 1, rates: good, allowed: true });
  const hostile: unknown[] = [
    { type: "solve.rates", id: 2, rates: { ...good, rates: { USD: -1 } }, allowed: true },
    {
      type: "solve.rates",
      id: 3,
      rates: { ...good, fetchedAt: Date.now() + 2 * DAY_MS },
      allowed: true,
    },
    { type: "solve.rates", id: 4, rates: good, allowed: "yes" },
    { type: "solve.rates", id: 5, rates: good },
    { type: "solve.rates", id: -1, rates: null, allowed: false },
    { type: "solve.rates", id: 6, rates: null, allowed: false, extra: 1 },
    JSON.parse(
      `{"type":"solve.rates","id":7,"allowed":true,"rates":{"format":1,"base":"EUR",` +
        `"day":"2026-10-06","fetchedAt":1,"rates":{"__proto__":{"polluted":true}}}}`,
    ),
  ];
  // Every one is refused by name, and none reaches Object.prototype.
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const rates = { ...good, rates: { [word]: 1 } };
      hostile.push({ type: "solve.rates", id: 8, rates, allowed: true });
    }
    for (const [index, message] of hostile.entries()) {
      assertEquals(sent(cache, message).map((reply) => reply.type), ["error"], `case ${index}`);
    }
  });
  // The good rates are still the worker's; the engine's table is emptied for the next test.
  assertEquals(cache.rates.state.rates, good);
  cache.rates.set(NO_RATES);
  cache.rates.prime();
});

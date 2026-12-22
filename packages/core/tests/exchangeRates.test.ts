/**
 * The exchange rates the core keeps for Solve (exchangeRates.ts, ADR-0073, #408): read from
 * their file and refused when it is not rates, fetched only while the person has exchange
 * rates turned on, written whole, and handed to every Solve worker, so a note converts money
 * offline and says how old its rates are.
 */
import { assert, assertEquals } from "@std/assert";
import { join } from "@std/path";
import { expectPrototypeUntouched, present, PROTOTYPE_WORDS } from "#test-kit";
import { MemoryAppState, newId } from "@notorious/vault";
import { DAY_MS, type ExchangeRates, RATES_FORMAT, type RatesState } from "@notorious/solve-engine";
import {
  ExchangeRatesKeeper,
  type ExchangeRatesSource,
  NO_EXCHANGE_RATES_SOURCE,
  RATES_FILE,
  readRatesFile,
  REFRESH_AFTER_MS,
} from "../module.ts";
import { AppCore } from "../src/appCore.ts";
import { writePreference } from "../src/preferences.ts";
import { PageBridge } from "../src/pageBridge.ts";
import { ask, askBoard, command, follow, nextEvent, resultsOf, treeChangeOf } from "../testing.ts";

/**
 * A set of rates fetched `ageMs` ago.
 */
function ratesAged(ageMs: number, usd = 1.1): ExchangeRates {
  return {
    format: RATES_FORMAT,
    base: "EUR",
    day: new Date(Date.now() - ageMs).toISOString().slice(0, 10),
    fetchedAt: Date.now() - ageMs,
    rates: { USD: usd, GBP: 0.85 },
  };
}

/**
 * A source that answers each fetch with the next of `answers` (a value, or an Error to
 * reject with), counting the fetches; once they run out it answers the last again.
 */
function sourceOf(answers: readonly unknown[]): ExchangeRatesSource & { fetched: number } {
  const source = {
    available: true,
    fetched: 0,
    latest(): Promise<unknown> {
      const answer = answers[Math.min(source.fetched, answers.length - 1)];
      source.fetched++;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
  };
  return source;
}

/**
 * Runs `run` with a fresh folder for the rates file, removed afterwards.
 */
async function inFolder(run: (file: string) => Promise<void>): Promise<void> {
  const folder = await Deno.makeTempDir({ prefix: "notorious-rates-" });
  try {
    await run(join(folder, RATES_FILE));
  } finally {
    await Deno.remove(folder, { recursive: true });
  }
}

/**
 * A keeper over `file` and `source`, with every state it handed on.
 */
async function keeperOf(file: string | null, source: ExchangeRatesSource, allowed: boolean) {
  const states: RatesState[] = [];
  const keeper = await ExchangeRatesKeeper.open(
    { file, source, changed: (state) => states.push(state) },
    allowed,
  );
  return { keeper, states };
}

Deno.test("exchange rates: off, nothing is ever fetched, and kept rates still convert", async () => {
  await inFolder(async (file) => {
    const kept = ratesAged(2 * DAY_MS);
    await Deno.writeTextFile(file, JSON.stringify(kept));
    const source = sourceOf([ratesAged(0)]);
    const { keeper, states } = await keeperOf(file, source, false);
    assertEquals(await keeper.refresh(), false);
    assertEquals(source.fetched, 0);
    assertEquals(states, [{ rates: kept, allowed: false }]);
    assertEquals(keeper.status.day, kept.day);
    await keeper.close();
  });
});

Deno.test("exchange rates: turned on with none kept, they are fetched at once and written", async () => {
  await inFolder(async (file) => {
    const fresh = ratesAged(0);
    const source = sourceOf([fresh]);
    const { keeper, states } = await keeperOf(file, source, false);
    assertEquals(keeper.state, { rates: null, allowed: false });
    keeper.allow(true);
    // The fetch turning on started is shared, not made twice.
    assertEquals(await keeper.refresh(), true);
    assertEquals(source.fetched, 1);
    assertEquals(keeper.state, { rates: fresh, allowed: true });
    assertEquals(await readRatesFile(file, Date.now()), fresh);
    assertEquals(states.at(-1), { rates: fresh, allowed: true });
    assertEquals(keeper.status, {
      day: fresh.day,
      checked: new Date(fresh.fetchedAt).toISOString(),
      problem: null,
    });
    await keeper.close();
  });
});

Deno.test("exchange rates: on at start, old rates are fetched again and fresh ones are not", async () => {
  await inFolder(async (file) => {
    await Deno.writeTextFile(file, JSON.stringify(ratesAged(REFRESH_AFTER_MS - 60_000)));
    const quiet = sourceOf([ratesAged(0)]);
    const first = await keeperOf(file, quiet, true);
    await first.keeper.close();
    assertEquals(quiet.fetched, 0, "rates under six hours old are not fetched again");
    await Deno.writeTextFile(file, JSON.stringify(ratesAged(REFRESH_AFTER_MS + 60_000)));
    const busy = sourceOf([ratesAged(0, 1.2)]);
    const second = await keeperOf(file, busy, true);
    await second.keeper.refresh();
    await second.keeper.close();
    assertEquals(busy.fetched, 1);
    assertEquals(second.keeper.state.rates?.rates["USD"], 1.2);
  });
});

Deno.test("exchange rates: a failed fetch keeps the rates and the file, and says why", async () => {
  await inFolder(async (file) => {
    const kept = ratesAged(2 * DAY_MS);
    await Deno.writeTextFile(file, JSON.stringify(kept));
    const before = await Deno.readTextFile(file);
    const answers: unknown[] = [
      new Error("the rates service answered 503"),
      { ...ratesAged(0), rates: { USD: -1 } },
      { ...ratesAged(0), fetchedAt: Date.now() + 2 * DAY_MS },
      "<html>",
      null,
    ];
    const source = sourceOf(answers);
    const { keeper } = await keeperOf(file, source, true);
    for (let index = 0; index < answers.length; index++) {
      await keeper.refresh();
      assertEquals(keeper.state.rates, kept, `answer ${index}`);
      assert(keeper.status.problem !== null, `answer ${index}`);
    }
    assertEquals(keeper.status.problem, "the rates service did not answer the latest rates");
    assertEquals(await Deno.readTextFile(file), before);
    await keeper.close();
  });
});

Deno.test("exchange rates: turned off or closed while a fetch runs, its answer is neither kept nor used", async () => {
  await inFolder(async (file) => {
    let answer: (value: unknown) => void = () => {};
    const slow: ExchangeRatesSource = {
      available: true,
      latest: () => new Promise((resolve) => answer = resolve),
    };
    const { keeper, states } = await keeperOf(file, slow, true);
    const running = keeper.refresh();
    keeper.allow(false);
    answer(ratesAged(0));
    assertEquals(await running, false);
    assertEquals(keeper.state.rates, null);
    assertEquals(await readRatesFile(file, Date.now()), null);
    assertEquals(states.at(-1), { rates: null, allowed: false });
    // Closed mid-fetch, the same.
    keeper.allow(true);
    const closing = keeper.close();
    answer(ratesAged(0));
    await closing;
    assertEquals(keeper.state.rates, null);
  });
});

Deno.test("exchange rates: a host that cannot fetch, or a full disk, leaves the rates as they were", async () => {
  const none = await keeperOf(null, NO_EXCHANGE_RATES_SOURCE, true);
  assertEquals(await none.keeper.refresh(), false);
  await none.keeper.close();
  // The rates file's folder is gone, as on a full or missing disk: the fetch is not kept.
  await inFolder(async (file) => {
    const nowhere = join(file, "missing", RATES_FILE);
    const { keeper } = await keeperOf(nowhere, sourceOf([ratesAged(0)]), true);
    await keeper.refresh();
    assertEquals(keeper.state.rates, null);
    assert(keeper.status.problem !== null);
    await keeper.close();
  });
});

Deno.test("exchange rates: a hostile rates file is refused, never read as rates", async () => {
  await inFolder(async (file) => {
    const good = ratesAged(0);
    const hostile: string[] = [
      "",
      "not json",
      "[]",
      "null",
      JSON.stringify({ ...good, format: 2 }),
      JSON.stringify({ ...good, rates: { USD: "1.1" } }),
      JSON.stringify({ ...good, rates: { USD: Number.MAX_VALUE } }),
      JSON.stringify({ ...good, fetchedAt: Date.now() + 2 * DAY_MS }),
      JSON.stringify({ ...good, day: "2026-02-30" }),
      `{"format":1,"base":"EUR","day":"${good.day}","fetchedAt":${good.fetchedAt},` +
      `"rates":{"__proto__":{"polluted":true}}}`,
      JSON.stringify({ ...good, padding: "x".repeat(70_000) }),
      ...PROTOTYPE_WORDS.map((word) => JSON.stringify({ ...good, rates: { [word]: 1 } })),
    ];
    await expectPrototypeUntouched(async () => {
      for (const [index, text] of hostile.entries()) {
        await Deno.writeTextFile(file, text);
        assertEquals(await readRatesFile(file, Date.now()), null, `file ${index}`);
        const { keeper } = await keeperOf(file, NO_EXCHANGE_RATES_SOURCE, false);
        assertEquals(keeper.state.rates, null, `file ${index}`);
        await keeper.close();
      }
    });
    // A folder where the file should be, and no file at all, read as none too.
    await Deno.remove(file);
    assertEquals(await readRatesFile(file, Date.now()), null);
    await Deno.mkdir(file);
    assertEquals(await readRatesFile(file, Date.now()), null);
  });
});

Deno.test("exchange rates: a write interrupted before its move leaves the last good set", async () => {
  await inFolder(async (file) => {
    const kept = ratesAged(DAY_MS);
    await Deno.writeTextFile(file, JSON.stringify(kept));
    // Quitting mid-write leaves the half-written file beside it, which is never read.
    await Deno.writeTextFile(`${file}.writing`, '{"format":1,"base":"EU');
    assertEquals(await readRatesFile(file, Date.now()), kept);
    const source = sourceOf([ratesAged(0, 1.3)]);
    const { keeper } = await keeperOf(file, source, true);
    await keeper.refresh();
    assertEquals((await readRatesFile(file, Date.now()))?.rates["USD"], 1.3);
    await keeper.close();
  });
});

/**
 * A core with exchange rates from `source`, kept in a folder of its own, and a note on a board
 * whose results the page hears.
 */
async function withNote(
  source: ExchangeRatesSource,
  kept: ExchangeRates | null,
  run: (core: AppCore, bridge: PageBridge, next: () => Promise<string>) => Promise<void>,
  openUnreleased = true,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-rates-core-" });
  const file = join(root, RATES_FILE);
  if (kept !== null) await Deno.writeTextFile(file, JSON.stringify(kept));
  const core = await AppCore.start({
    appState: new MemoryAppState(),
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    exchangeRates: { source, file },
    // Settings, Numbers is held back in a shipped build (`solve.numbers`), and with it the fetch;
    // these tests are about rates through the core, so the developer switch opens it.
    unreleasedPlugins: openUnreleased,
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    await ask(bridge, command("app.vault.create", { name: "Rates", location: root }));
    const tree = await askBoard(bridge, { name: "Trip" });
    const board = present(treeChangeOf(tree).board, "the new board");
    await follow(bridge, `board/${board}`);
    let cursor = (await bridge.next(-1)).cursor;
    // Each call answers the note's next results, as the page hears them.
    const next = async () => {
      const event = await nextEvent(bridge, cursor, "board.results");
      cursor = (await bridge.next(cursor)).cursor;
      return resultsOf(event).lines.map((line) => line.text).join(" | ");
    };
    const block = { id: "n1", kind: "note", x: 0, y: 0, w: 320, h: 120, text: "$100 in GBP" };
    const add = { command: "board.block.add", input: { block } };
    await ask(bridge, { type: "board.run", board, commands: [add], note: null });
    await run(core, bridge, next);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("exchange rates through the core: offline with none, a note says how to turn them on", async () => {
  const source = sourceOf([ratesAged(0)]);
  await withNote(source, null, async (_core, _bridge, next) => {
    assertEquals(await next(), "No exchange rates yet: turn on exchange rates in Settings");
    assertEquals(source.fetched, 0);
  });
});

Deno.test("exchange rates through the core: turned on, the note converts with the fetched rates", async () => {
  const source = sourceOf([ratesAged(0)]);
  await withNote(source, null, async (core, bridge, next) => {
    assertEquals(await next(), "No exchange rates yet: turn on exchange rates in Settings");
    await ask(bridge, command("app.preference.set", { name: "exchangeRates", value: "on" }));
    // The note is worked out again once the rates arrive; earlier answers may come first.
    let shown = await next();
    for (let tries = 0; shown !== "£77.27" && tries < 5; tries++) shown = await next();
    assertEquals(shown, "£77.27");
    // Turning the switch on fetches once, at once. The note shows the rates only after that fetch
    // ended, so the refresh asked for now cannot share it and makes the second, never a third.
    assertEquals(source.fetched, 1);
    await core.refreshExchangeRates();
    assertEquals(source.fetched, 2);
    const snapshot = await core.snapshot();
    assertEquals(snapshot.preferences.exchangeRates, "on");
    assertEquals(snapshot.exchangeRates.problem, null);
    assert(snapshot.exchangeRates.day !== null);
  });
});

Deno.test("exchange rates through the core: with Numbers held, a note says rates are not available and names no setting", async () => {
  const source = sourceOf([ratesAged(0)]);
  await withNote(source, null, async (_core, _bridge, next) => {
    assertEquals(
      await next(),
      "No exchange rates yet: conversions need them and they are not available in this version",
    );
    assertEquals(source.fetched, 0);
  }, false);
});

Deno.test("exchange rates through the core: with Numbers held, kept stale rates still convert and say their day", async () => {
  const kept = { ...ratesAged(3 * DAY_MS), day: "2026-10-02" };
  await withNote(NO_EXCHANGE_RATES_SOURCE, kept, async (_core, _bridge, next) => {
    const shown = await next();
    assert(shown.startsWith("£77.27 (rates from Oct 2"), shown);
  }, false);
});

Deno.test("exchange rates through the core: stale kept rates convert offline and say their day", async () => {
  const kept = { ...ratesAged(3 * DAY_MS), day: "2026-10-02" };
  await withNote(NO_EXCHANGE_RATES_SOURCE, kept, async (_core, _bridge, next) => {
    const shown = await next();
    assert(shown.startsWith("£77.27 (rates from Oct 2"), shown);
  });
});

Deno.test("exchange rates through the core: fresh kept rates convert offline with nothing added", async () => {
  await withNote(NO_EXCHANGE_RATES_SOURCE, ratesAged(60_000), async (_core, _bridge, next) => {
    assertEquals(await next(), "£77.27");
  });
});

/**
 * Starts a core with the switch for exchange rates on and counts what reaches `source`, in a
 * shipped build (`openUnreleased` false) or a development run with the developer switch.
 */
async function fetchesWith(openUnreleased: boolean, turnOnLater: boolean): Promise<number> {
  // A folder of its own for the rates file, and a source that counts what is asked of it.
  const root = await Deno.makeTempDir({ prefix: "notorious-rates-held-" });
  const source = sourceOf([ratesAged(0)]);
  const appState = new MemoryAppState();
  if (!turnOnLater) await writePreference(appState, "exchangeRates", "on");
  // The core starts as the shipped app does, or with the developer switch that opens held rows.
  const core = await AppCore.start({
    appState,
    person: "Sam",
    defaultLocation: join(root, "Documents"),
    exchangeRates: { source, file: join(root, RATES_FILE) },
    pluginDefaults: "public",
    ...(openUnreleased ? { unreleasedPlugins: true } : {}),
  }, () => newId());
  const bridge = new PageBridge(core);
  try {
    if (turnOnLater) {
      await ask(bridge, command("app.preference.set", { name: "exchangeRates", value: "on" }));
    }
    // A refresh asks the source only when rates are allowed.
    await core.refreshExchangeRates();
    return source.fetched;
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("exchange rates: while Settings, Numbers is held, the stored switch fetches nothing, at start or when set", async () => {
  // The Numbers section was the only place to turn rates off, so a held section fetches nothing.
  assertEquals(await fetchesWith(false, false), 0, "on at start, held");
  assertEquals(await fetchesWith(false, true), 0, "turned on while held");
});

Deno.test("exchange rates: with the developer switch the stored switch fetches again", async () => {
  assert(await fetchesWith(true, false) >= 1, "on at start, open");
});

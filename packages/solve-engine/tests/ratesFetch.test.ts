/**
 * Fetching the latest rates in the rates worker (ratesFetch.ts, ADR-0073): one request to the
 * one address, its answer read within a size and a time limit and checked, and every way it
 * can go wrong answered with a sentence that says which, never a raw error or a hang.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { expectPrototypeUntouched } from "#test-kit";
import {
  fetchLatestRates,
  handleRatesMessage,
  MAX_RATES_BYTES,
  RATES_URL,
  type RatesFetch,
  type RatesReply,
} from "../module.ts";
import { NOW, ratesFetched } from "./ratesFixture.ts";
import {
  FormatError,
  IOError,
  LimitExceededError,
  TimeoutError,
} from "@notorious/validation/errors";

/**
 * The service's latest answer for the fixture's rates.
 */
const LATEST = JSON.stringify({
  amount: 1.0,
  base: "EUR",
  date: "2026-10-06",
  rates: { USD: 1.1, GBP: 0.85, JPY: 160 },
});

/**
 * A fetch that answers `body` with `status`, noting each address and option it was given.
 */
function answering(body: BodyInit | null, status = 200, asked: RequestInit[] = []): RatesFetch {
  return (url, options) => {
    assertEquals(url, RATES_URL);
    asked.push(options);
    return Promise.resolve(new Response(body, { status }));
  };
}

Deno.test("rates fetch: the latest rates are read and stamped with when they came", async () => {
  const asked: RequestInit[] = [];
  assertEquals(await fetchLatestRates(answering(LATEST, 200, asked), () => NOW), ratesFetched());
  // A redirect is refused rather than followed, and the request can be stopped.
  assertEquals(asked[0]?.redirect, "error");
  assert(asked[0]?.signal instanceof AbortSignal);
});

Deno.test("rates fetch: an error status, an unreadable answer or other data is refused by name", async () => {
  // An error status is the service failing (IOError); anything else is an answer that does
  // not read (FormatError).
  const failing: [BodyInit, number][] = [[LATEST, 503], [LATEST, 404]];
  const malformed: (BodyInit | null)[] = [
    "<html>busy</html>",
    "",
    null,
    new Uint8Array([0xff, 0xfe, 0x7b]),
    '{"amount":1,"base":"EUR"}',
    '{"amount":1,"base":"EUR","date":"2026-10-06","rates":{"__proto__":{"x":1}}}',
    "[]",
  ];
  await expectPrototypeUntouched(async () => {
    for (const [body, status] of failing) {
      const error = await assertRejects(
        () => fetchLatestRates(answering(body, status), () => NOW),
        IOError,
      );
      assertEquals([error.code, error.context["status"]], ["io.failed", status]);
    }
    for (const body of malformed) {
      const error = await assertRejects(
        () => fetchLatestRates(answering(body), () => NOW),
        FormatError,
      );
      assertEquals(error.code, "data.malformed");
    }
  });
});

Deno.test("rates fetch: an answer past the size limit is let go, never held in memory", async () => {
  let pulled = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled++;
      controller.enqueue(new Uint8Array(16 * 1024).fill(0x20));
    },
  });
  const tooLarge = await assertRejects(
    () => fetchLatestRates(answering(endless), () => NOW),
    LimitExceededError,
  );
  assertEquals([tooLarge.code, tooLarge.context["limit"]], ["limit.exceeded", MAX_RATES_BYTES]);
  assert(pulled * 16 * 1024 <= MAX_RATES_BYTES + 32 * 1024, `read ${pulled} pieces`);
  // An answer exactly at the limit is still read.
  const atLimit = " ".repeat(MAX_RATES_BYTES - LATEST.length) + LATEST;
  assertEquals(await fetchLatestRates(answering(atLimit), () => NOW), ratesFetched());
});

Deno.test("rates fetch: a service that cannot be reached or does not answer in time is said so", async () => {
  const unreachable: RatesFetch = () => Promise.reject(new TypeError("dns error: no such host"));
  const unreached = await assertRejects(() => fetchLatestRates(unreachable, () => NOW), IOError);
  // What the network said is kept as the cause.
  assert(unreached.cause instanceof TypeError);
  // A service that never answers is given up on when its time is up.
  const silent: RatesFetch = (_url, options) =>
    new Promise((_resolve, reject) =>
      options.signal?.addEventListener("abort", () => reject(options.signal?.reason))
    );
  const late = await assertRejects(() => fetchLatestRates(silent, () => NOW, 20), TimeoutError);
  assertEquals([late.code, late.context["timeoutMs"]], ["operation.timed-out", 20]);
  // One that answers its head and then stalls is given up on too.
  const stalling: RatesFetch = (_url, options) => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        options.signal?.addEventListener("abort", () => controller.error(options.signal?.reason));
      },
    });
    return Promise.resolve(new Response(body));
  };
  await assertRejects(() => fetchLatestRates(stalling, () => NOW, 20), TimeoutError);
});

/**
 * Offers one message to the rates worker's handler and waits for what it posts.
 */
async function offered(message: unknown, fetcher: RatesFetch): Promise<RatesReply[]> {
  const replies: RatesReply[] = [];
  const taken = handleRatesMessage(message, (reply) => replies.push(reply), fetcher);
  for (let turn = 0; taken && replies.length === 0 && turn < 100; turn++) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  return replies;
}

Deno.test("rates fetch: the rates worker answers a fetch with the rates or why not", async () => {
  const [fetched] = await offered({ type: "rates.fetch", id: 4 }, answering(LATEST));
  assertEquals(fetched?.type, "rates.fetched");
  assertEquals(fetched?.id, 4);
  const [failed] = await offered({ type: "rates.fetch", id: 5 }, answering(LATEST, 500));
  assertEquals(failed, {
    type: "error",
    id: 5,
    code: "handler_failed",
    message: "the rates service answered 500",
  });
});

Deno.test("rates fetch: the rates worker leaves other messages alone and refuses bad ones", async () => {
  const never: RatesFetch = () => Promise.reject(new Error("must not be called"));
  assertEquals(await offered({ type: "ping", id: 1 }, never), []);
  assertEquals(await offered(null, never), []);
  assertEquals(await offered("rates.fetch", never), []);
  for (
    const message of [{ type: "rates.fetch" }, { type: "rates.fetch", id: -1 }, {
      type: "rates.fetch",
      id: 1,
      url: "https://example.com/",
    }]
  ) {
    const replies = await offered(message, never);
    assertEquals(replies.map((reply) => reply.type), ["error"]);
  }
});

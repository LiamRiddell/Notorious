/**
 * @module
 * Waiting for the app's page to open (#4521): a page that is slow and still getting somewhere opens,
 * and one that stands still, never answers or is not there fails and says that the app did not open.
 */
import { assert, assertEquals, assertRejects } from "@std/assert";
import { ScenarioError } from "../gherkin.ts";
import { type OpeningPage, type OpeningSigns, opensPage, workOf } from "../pageOpening.ts";

/**
 * Three looks in a row that find nothing new, a moment apart, and no more than two seconds in all.
 */
const LIMITS = { stillLooks: 3, pauseMs: 1, longestMs: 2_000, mostWork: 30 };

/**
 * The signs of a page that asks for nothing more and has used `work` seconds of processor time.
 */
function signsOf(work = 1, answered: () => number = () => 1): OpeningSigns {
  return { answered, worked: () => Promise.resolve(work) };
}

/**
 * A page that says at each look what `answers` has for it, by the number of the look.
 */
function pageThat(answers: (look: number) => string | Promise<string>): {
  page: OpeningPage;
  looks: () => number;
  asked: string[];
} {
  let looks = 0;
  const asked: string[] = [];
  const page: OpeningPage = {
    goto: (url, options) => {
      asked.push(`${url} ${options?.waitUntil}`);
      return Promise.resolve();
    },
    evaluate: () => Promise.resolve(answers(looks++)),
  };
  return { page, looks: () => looks, asked };
}

/**
 * The failure of `opening`, which has to be a scenario's own.
 */
async function failureOf(opening: Promise<void>): Promise<string> {
  const error = await assertRejects(() => opening, ScenarioError);
  assertEquals(error.problem, "scenario.invalid");
  return error.message;
}

Deno.test("page opening: a page that is there at once is not waited for", async () => {
  const { page, looks, asked } = pageThat(() => "open");
  await opensPage(page, "http://127.0.0.1:1", signsOf(), LIMITS);
  assertEquals([looks(), asked], [1, ["http://127.0.0.1:1 commit"]]);
});

Deno.test("page opening: a slow page that gets somewhere opens, however many looks it takes", async () => {
  const { page, looks } = pageThat((look) =>
    look < 60 ? `loading ${Math.floor(look / 3)}` : "open"
  );
  await opensPage(page, "http://127.0.0.1:1", signsOf(), LIMITS);
  assertEquals(looks(), 61);
});

Deno.test("page opening: a page that still asks the app for something is not standing still", async () => {
  let answered = 0;
  const { page } = pageThat((look) => look < 30 ? "interactive 4 900" : "open");
  await opensPage(page, "http://127.0.0.1:1", signsOf(1, () => Math.floor(++answered / 3)), LIMITS);
  assertEquals(answered, 30);
});

Deno.test("page opening: a page that stands still fails, and says where it stood", async () => {
  const { page, looks } = pageThat(() => "loading 2 14");
  const said = await failureOf(opensPage(page, "http://127.0.0.1:1", signsOf(), LIMITS));
  assertEquals(
    said,
    "The app did not open: the page stood still while it was loading. Last seen at: loading 2 14.",
  );
  assertEquals(looks(), LIMITS.stillLooks + 2);
});

Deno.test("page opening: a page that never answers fails once the longest wait is over", async () => {
  const { page } = pageThat(() => new Promise(() => {}));
  const limits = { ...LIMITS, longestMs: 40 };
  const said = await failureOf(opensPage(page, "http://127.0.0.1:1", signsOf(), limits));
  assert(said.startsWith("The app did not open: the page was still loading"), said);
  assert(said.endsWith("It never answered."), said);
});

Deno.test("page opening: hostile: a page that keeps changing and never opens ends at the longest wait", async () => {
  const { page } = pageThat((look) => `complete ${look} ${"9".repeat(300)}`);
  const limits = { ...LIMITS, longestMs: 60 };
  await failureOf(opensPage(page, "http://127.0.0.1:1", signsOf(), limits));
});

Deno.test("page opening: an app that is not there says so, with the browser's own words behind it", async () => {
  const gone = new TypeError("net::ERR_CONNECTION_REFUSED");
  const page: OpeningPage = {
    goto: () => Promise.reject(gone),
    evaluate: () => Promise.resolve("open"),
  };
  const error = await assertRejects(
    () => opensPage(page, "http://127.0.0.1:1", signsOf(), LIMITS),
    ScenarioError,
    "The app did not open: its page never came",
  );
  assertEquals(error.cause, gone);
});

Deno.test("page opening: an app that froze first fails, however slowly the computer let it", async () => {
  const { page } = pageThat((look) => look === 0 ? "loading 2 14" : "open");
  const said = await failureOf(opensPage(page, "http://127.0.0.1:1", signsOf(45.2), LIMITS));
  assertEquals(
    said,
    "The app did not open: the page was busy for 45 seconds first. Last seen at: loading 2 14.",
  );
  const { page: starved } = pageThat((look) => look < 40 ? `loading ${look}` : "open");
  await opensPage(starved, "http://127.0.0.1:1", signsOf(30), LIMITS);
});

Deno.test("page opening: a page that loads itself again is not a failure, and any other error is", async () => {
  const again = new Error("page.evaluate: Execution context was destroyed, most likely because of");
  const { page, looks } = pageThat((look) =>
    look === 1 ? Promise.reject(again) : look < 3 ? "" : "open"
  );
  await opensPage(page, "http://127.0.0.1:1", signsOf(), LIMITS);
  assertEquals(looks(), 4);
  const { page: closed } = pageThat(() => Promise.reject(new Error("Target page has been closed")));
  await assertRejects(
    () => opensPage(closed, "http://127.0.0.1:1", signsOf(), LIMITS),
    Error,
    "has been closed",
  );
});

Deno.test("page opening: a page's work is the time its own thread ran", async () => {
  const sent: string[] = [];
  const worked = await workOf({
    send: (method, params) => {
      sent.push(`${method} ${JSON.stringify(params ?? {})}`);
      const metrics = [{ name: "Nodes", value: 9 }, { name: "TaskDuration", value: 2.5 }];
      return Promise.resolve(method === "Performance.getMetrics" ? { metrics } : {});
    },
    on: () => {},
  });
  assertEquals(await worked(), 2.5);
  const silent = await workOf({ send: () => Promise.resolve({ metrics: [] }), on: () => {} });
  await assertRejects(() => silent(), ScenarioError, "does not say how long its page worked");
  assertEquals(sent, [
    'Performance.enable {"timeDomain":"threadTicks"}',
    "Performance.getMetrics {}",
  ]);
});

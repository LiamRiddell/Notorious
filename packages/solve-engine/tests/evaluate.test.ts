import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import {
  EngineCache,
  evaluateNote,
  handleSolveMessage,
  makeEngine,
  MAX_ENGINES,
  type SolveReply,
} from "../engine.ts";

Deno.test("solve: each line is worked out with the lines before it, prose gets nothing", () => {
  const engine = makeEngine();
  const lines = evaluateNote(
    engine,
    "# Trip\nflights = 2 * 640 GBP\nhotel = 5 * 120 GBP\nflights + hotel\nsome words here\nTotal: 12 * 4",
  );
  engine.clear();
  assertEquals(lines.map((line) => [line.line, line.text]), [
    [1, "£1,280.00"],
    [2, "£600.00"],
    [3, "£1,880.00"],
    [5, "48"],
  ]);
  assert(lines.every((line) => !line.error));
});

Deno.test("solve: hostile and empty notes are worked out without throwing", () => {
  const engine = makeEngine();
  for (
    const text of [
      ...TEXT_EDGES,
      ...PROTOTYPE_WORDS,
      "",
      "\n\n\n",
      "1/0",
      "9".repeat(5000),
      "(".repeat(2000),
    ]
  ) {
    const lines = evaluateNote(engine, text);
    assert(Array.isArray(lines), text.slice(0, 20));
  }
  engine.clear();
});

Deno.test("solve: the worker's messages are read by name, and answered with results", () => {
  const cache = new EngineCache();
  const replies: SolveReply[] = [];
  const post = (reply: SolveReply) => void replies.push(reply);
  assertEquals(handleSolveMessage(cache, { type: "ping", id: 1 }, post), false);
  assertEquals(handleSolveMessage(cache, null, post), false);
  handleSolveMessage(cache, { type: "solve.evaluate", id: 2, note: "n1", text: "12 * 4" }, post);
  handleSolveMessage(cache, { type: "solve.evaluate", id: -1, note: "n1", text: "" }, post);
  handleSolveMessage(cache, { type: "solve.evaluate", id: 3, note: "", text: "" }, post);
  handleSolveMessage(cache, {
    type: "solve.evaluate",
    id: 4,
    note: "n1",
    text: "x".repeat(100_001),
  }, post);
  handleSolveMessage(cache, { type: "solve.evaluate", id: 5, note: "n1", text: 7 }, post);
  assertEquals(replies[0], {
    type: "solve.result",
    id: 2,
    note: "n1",
    lines: [{ line: 0, text: "48", error: false }],
  });
  assertEquals(replies.slice(1).map((reply) => reply.type), ["error", "error", "error", "error"]);
});

Deno.test("solve: engines stay warm per note, the least used let go past the limit", () => {
  const cache = new EngineCache();
  const first = cache.for("n0");
  assert(cache.for("n0") === first, "the same note keeps its engine");
  for (let note = 1; note <= MAX_ENGINES + 5; note++) cache.for(`n${note}`);
  assertEquals(cache.size, MAX_ENGINES);
  assert(cache.for("n0") !== first, "a note used long ago gets a new engine");
});

/**
 * The refusal the worker answers `data` with: its id and message, or undefined when there is none.
 */
function refusal(data: unknown): { id: number | null; message: string } | undefined {
  const replies: SolveReply[] = [];
  handleSolveMessage(new EngineCache(), data, (reply) => void replies.push(reply));
  const reply = replies[0];
  return reply?.type === "error" ? { id: reply.id, message: reply.message } : undefined;
}

Deno.test("solve: a bad message is refused by the field at fault, with its id when it has one", () => {
  const good = { type: "solve.evaluate", id: 7, note: "n1", text: "1 + 1" };
  assertEquals(refusal(good), undefined);
  const cases: [Record<string, unknown>, number | null, string][] = [
    [{ ...good, id: -1 }, null, "solve.evaluate.id: must be from 0"],
    [{ ...good, id: 2 ** 53 }, null, "solve.evaluate.id"],
    [{ ...good, note: "" }, 7, "solve.evaluate.note: must be at least 1 character"],
    [{ ...good, note: "n".repeat(129) }, 7, "solve.evaluate.note: must be at most 128 characters"],
    [{ ...good, text: 7 }, 7, "solve.evaluate.text: must be text"],
    [{ ...good, text: "x".repeat(100_001) }, 7, "solve.evaluate.text: must be at most"],
    [{ ...good, text: "broken \uD800" }, 7, "solve.evaluate.text: holds a broken character"],
    [{ ...good, extra: 1 }, 7, 'solve.evaluate: unexpected field "extra"'],
  ];
  for (const [message, id, problem] of cases) {
    const refused = refusal(message);
    assertEquals(refused?.id, id, problem);
    assert(refused?.message.startsWith(problem), `${refused?.message}`);
  }
  // Boundary: a note id of 128 characters and a text of exactly 100,000 are worked out.
  assertEquals(refusal({ ...good, note: "n".repeat(128), text: "1".repeat(100_000) }), undefined);
});

Deno.test("solve: hostile: prototype words, inherited fields and getters are never read", async () => {
  await expectPrototypeUntouched(() => {
    const cache = new EngineCache();
    const post = () => {};
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(handleSolveMessage(cache, { type: word, id: 1 }, post), false, word);
      // A prototype word is an ordinary note id.
      assertEquals(refusal({ type: "solve.evaluate", id: 1, note: word, text: "2" }), undefined);
    }
    const inherited = Object.create({ type: "solve.evaluate", id: 1, note: "n1", text: "2" });
    assertEquals(handleSolveMessage(cache, inherited, post), false);
    const getter = Object.defineProperty({ id: 1, note: "n1", text: "2" }, "type", {
      get: () => "solve.evaluate",
    });
    assertEquals(handleSolveMessage(cache, getter, post), false);
    const smuggled = JSON.parse(
      '{"type":"solve.evaluate","id":1,"note":"n","text":"2","__proto__":{}}',
    );
    assertEquals(refusal(smuggled)?.message, 'solve.evaluate: unexpected field "__proto__"');
  });
});

Deno.test("solve: a result cut at 200 characters never ends in half a character", () => {
  const engine = makeEngine();
  // A long text result whose 200th code unit is the first half of an emoji's surrogate pair. It is
  // joined to an empty string, since one quoted string alone is no calculation (#3938).
  const lines = evaluateNote(engine, `"${"a".repeat(199)}\u{1F600}" + ""`);
  engine.clear();
  assertEquals(lines.length, 1);
  // The half character is replaced rather than left broken, so the pool can read the answer.
  assertEquals(lines[0]?.text, `${"a".repeat(199)}\u{FFFD}`);
});

Deno.test("solve: a list marker starts a line, so a listed sum is worked out after it (#170)", () => {
  const engine = makeEngine();
  const lines = evaluateNote(
    engine,
    "- 2 + 3\n* 4 * 2\n1. 10 / 2\n  - 1 + 1\n2) 7 - 1\n-2 + 3\n- buy milk",
  );
  engine.clear();
  assertEquals(lines.map((line) => [line.line, line.text]), [
    [0, "5"],
    [1, "8"],
    [2, "5"],
    [3, "2"],
    [4, "6"],
    [5, "1"],
  ]);
});

Deno.test("solve: a thousand list items are worked out each on its own line", () => {
  const engine = makeEngine();
  const text = Array.from(
    { length: 1_000 },
    (_, line) => `${line % 2 === 0 ? "-" : "1."} ${line} + 1`,
  )
    .join("\n");
  const lines = evaluateNote(engine, text);
  engine.clear();
  assertEquals(lines.length, 1_000);
  assertEquals(lines[999], { line: 999, text: "1,000", error: false });
});

/**
 * The results of `text`'s lines on a new engine, each its line, as the card shows it, and
 * whether it is an error.
 */
function resultsOf(text: string): [number, string, boolean][] {
  const engine = makeEngine();
  try {
    return evaluateNote(engine, text).map((line) => [line.line, line.text, line.error]);
  } finally {
    engine.clear();
  }
}

/**
 * A time of day as Solve writes one: hours, a colon and minutes.
 */
const TIME_OF_DAY = /\d:\d\d/;

Deno.test("solve: a line that is only sum or total adds the block above it (#447)", () => {
  assertEquals(resultsOf("10\n20\nsum").at(-1), [2, "30", false]);
  assertEquals(resultsOf("10 km\n20 km\ntotal").at(-1), [2, "30.00 km", false]);
  assertEquals(resultsOf("£5\n£2.50\nTotal").at(-1), [2, "£7.50", false]);
  assertEquals(resultsOf("- 10\n- 20\nsum").at(-1), [2, "30", false], "a listed block");
  assertEquals(resultsOf("1. 10\n2. 20\n3. sum").at(-1), [2, "30", false], "a numbered list");
  // Boundary: a blank line ends the block, so the sum takes only the lines after it.
  assertEquals(resultsOf("10\n20\n\n5\nsum").at(-1), [4, "5", false]);
  assertEquals(resultsOf("10\n20\nsum\n5\nsum").at(-1), [4, "35", false]);
  assertEquals(resultsOf("10\r\n20\r\nsum").at(-1), [2, "30", false], "CRLF");
});

Deno.test("solve: a sum it cannot honestly give is refused by name, never a wrong total", () => {
  // A date in the block is not a figure to add.
  const dated = resultsOf("10\n20\ntoday + 3 weeks\nsum").at(-1);
  assertEquals(dated?.[0], 3);
  assert(dated?.[2] === true && dated[1].includes("Line 3 is not a plain number"), dated?.[1]);
  // Nothing above it to add.
  const alone = resultsOf("sum").at(-1);
  assert(alone?.[2] === true && alone[1].startsWith("No lines above"), alone?.[1]);
  const underHeading = resultsOf("# Costs\nsum").at(-1);
  assertEquals(underHeading?.[2], true);
  // Units that cannot be added.
  assertEquals(resultsOf("2 km\n3 kg\nsum").at(-1)?.[2], true);
});

Deno.test("solve: hostile: look-alike sums, typos and a sum of sums never throw", () => {
  // Cyrillic `ѕ` is not Latin `s`, so the line is prose with no result.
  // A bare number is the line said back, so it has no result either (#3938).
  assertEquals(resultsOf("10\n20\n\u0455um"), []);
  assertEquals(resultsOf("10\n20\nsumm"), []);
  for (const text of ["sum\n".repeat(2_000), `${"1\n".repeat(5_000)}sum`, "<b>sum</b>"]) {
    assert(Array.isArray(resultsOf(text)), text.slice(0, 20));
  }
  assertEquals(resultsOf(`${"1\n".repeat(5_000)}sum`).at(-1), [5_000, "5,000", false]);
});

Deno.test("solve: a day named from today shows as a date, and only now keeps the clock (#448)", () => {
  const days = ["today", "tomorrow", "yesterday", "next friday", "3 days ago", "today + 3 weeks"];
  const shown = resultsOf([...days, "- tomorrow", "this friday"].join("\n"));
  assertEquals(shown.length, days.length + 2);
  for (const [line, text, error] of shown) {
    assert(!error && !TIME_OF_DAY.test(text), `line ${line} shows ${text}`);
  }
  // A count of days is whole, and below zero from 26 December, once the day has passed.
  const [[, until] = [0, "", true]] = resultsOf("days until 25 december");
  assert(/^-?\d+ days?$/.test(until), until);
  // `now` and a span shorter than a day ask about the clock.
  const [[, now] = [0, "", true]] = resultsOf("now");
  assert(TIME_OF_DAY.test(now), now);
  // Boundary: the start of today plus a day is tomorrow, and a time of day added shows it.
  const [[, dayAfter] = [0, "", true], [, tomorrow] = [1, "", true]] = resultsOf(
    "today + 1 day\ntomorrow",
  );
  assertEquals(dayAfter, tomorrow);
  assert(TIME_OF_DAY.test(resultsOf("today + 90 minutes")[0]?.[1] ?? ""));
});

Deno.test("solve: hostile: dates past the calendar and misspelled days never throw", () => {
  for (
    const text of ["today + 1e400 weeks", "tomorow", "next fridday", "today - today", "today\u200B"]
  ) {
    assert(Array.isArray(resultsOf(text)), text);
  }
});

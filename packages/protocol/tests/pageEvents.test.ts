/**
 * The page's wait for events: the cursor it sends and the answer it is given, one shared model
 * the core builds and the page reads, sent as JSON text and read back from it (#1443).
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, NUMERIC_EDGES, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import { check, is } from "@notorious/validation";
import {
  CORE_SERVER_SCHEMAS,
  encodePageEvents,
  MAX_PAGE_EVENTS,
  PAGE_EVENT_CURSOR,
  PAGE_EVENTS_ANSWER,
  type PageEventsAnswer,
  readPageEvents,
} from "../module.ts";

const EVENT = { type: "event", topic: "app", seq: 1, name: "app.changed", data: null } as const;

Deno.test("page events: a cursor is a whole number from 0 to the largest safe one", () => {
  for (const cursor of [0, 1, 7, 10_000, Number.MAX_SAFE_INTEGER]) {
    assertEquals(check(PAGE_EVENT_CURSOR, cursor), { ok: true, value: cursor }, String(cursor));
  }
  assertEquals(is(PAGE_EVENT_CURSOR, -0), true, "negative zero is zero");
});

Deno.test("page events: a page starting out, or sending nonsense, sends no cursor", () => {
  const refused = [
    -1,
    0.5,
    Number.MIN_VALUE,
    Number.MAX_SAFE_INTEGER + 1,
    Number.MAX_VALUE,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    Number.NaN,
    "3",
    "",
    null,
    undefined,
    [3],
    { cursor: 3 },
    3n,
  ];
  for (const value of refused) assertEquals(is(PAGE_EVENT_CURSOR, value), false, String(value));
});

Deno.test("page events: an answer reads whole, with each event left to be read on its own", () => {
  const answer: PageEventsAnswer = { cursor: 4, events: [EVENT], restart: false };
  const read = check(PAGE_EVENTS_ANSWER, answer);
  assert(read.ok);
  assertEquals(read.value, answer);
  // An event the page does not understand still arrives, so the page drops only that one.
  const odd = check(PAGE_EVENTS_ANSWER, { cursor: 0, events: [EVENT, "odd", null], restart: true });
  assert(odd.ok);
  assertEquals(odd.value.events.map((event) => is(CORE_SERVER_SCHEMAS.event, event)), [
    true,
    false,
    false,
  ]);
  assertEquals(is(PAGE_EVENTS_ANSWER, { cursor: 0, events: [], restart: true }), true);
});

Deno.test("page events: an answer at its limit reads, and one past it is refused", () => {
  const full = Array.from({ length: MAX_PAGE_EVENTS }, () => EVENT);
  assertEquals(is(PAGE_EVENTS_ANSWER, { cursor: 1, events: full, restart: false }), true);
  const over = [...full, EVENT];
  const read = check(PAGE_EVENTS_ANSWER, { cursor: 1, events: over, restart: false });
  assert(!read.ok);
  assertEquals(read.problem.path, "value.events");
  assertEquals(read.problem.message, `must hold at most ${MAX_PAGE_EVENTS} items`);
});

Deno.test("page events: hostile: any other shape is refused by its field, never thrown", async () => {
  await expectPrototypeUntouched(() => {
    const good = { cursor: 1, events: [], restart: false };
    for (const value of VALUE_EDGES) {
      assertEquals(is(PAGE_EVENTS_ANSWER, value), false, String(typeof value));
      assertEquals(is(PAGE_EVENTS_ANSWER, { ...good, events: value }), Array.isArray(value));
      assertEquals(is(PAGE_EVENTS_ANSWER, { ...good, restart: value }), value === true);
    }
    for (const cursor of NUMERIC_EDGES) {
      const whole = Number.isSafeInteger(cursor) && cursor >= 0;
      assertEquals(is(PAGE_EVENTS_ANSWER, { ...good, cursor }), whole, String(cursor));
    }
    // A field the answer never has, prototype names among them, is refused.
    for (const word of [...PROTOTYPE_WORDS, "extra"]) {
      const smuggled = JSON.parse(`{"cursor": 1, "events": [], "restart": false, "${word}": {}}`);
      assertEquals(is(PAGE_EVENTS_ANSWER, smuggled), false, word);
    }
    const missing = check(PAGE_EVENTS_ANSWER, { cursor: 1, events: [] });
    assert(!missing.ok);
    assertEquals(missing.problem.message, 'missing field "restart"');
  });
});

Deno.test("page events: an answer sent as JSON text reads as the answer it encodes (#1443)", () => {
  const answer: PageEventsAnswer = { cursor: 9, events: [EVENT], restart: false };
  const text = encodePageEvents(answer);
  assertEquals(typeof text, "string");
  assertEquals(readPageEvents(text), { ok: true, value: answer });
  // The host's own answers, the development server and tests hand over the object itself.
  assertEquals(readPageEvents(answer), { ok: true, value: answer });
  const recovered = readPageEvents(encodePageEvents({ ...answer, core: "recovered" }));
  assert(recovered.ok);
  assertEquals(recovered.value.core, "recovered");
});

Deno.test("page events: text that is not JSON, or not an answer, is refused by name", () => {
  for (const raw of ["", "{", "not json", "null", "[]", '"text"', "{}", '{"cursor":-1}']) {
    const read = readPageEvents(raw);
    assert(!read.ok, raw);
    assert(read.problem.path.startsWith("events"), read.problem.path);
  }
  for (const raw of [null, undefined, 4, [], true]) assert(!readPageEvents(raw).ok, String(raw));
});

Deno.test("page events: hostile: prototype names in the text never reach a prototype", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const text = `{"cursor":1,"events":[],"restart":false,${
        JSON.stringify(word)
      }:{"polluted":1}}`;
      const read = readPageEvents(text);
      if (read.ok) assertEquals(Reflect.get(read.value, "polluted"), undefined, word);
      const event = { ...EVENT, data: { [word]: 1 } };
      const inner = readPageEvents(
        encodePageEvents({ cursor: 1, events: [event], restart: false }),
      );
      assert(inner.ok, word);
    }
  });
});

Deno.test("page events: an answer at its limit goes as text and reads back whole", () => {
  const full = Array.from({ length: MAX_PAGE_EVENTS }, () => EVENT);
  const read = readPageEvents(encodePageEvents({ cursor: 1, events: full, restart: false }));
  assert(read.ok);
  assertEquals(read.value.events.length, MAX_PAGE_EVENTS);
  const over = readPageEvents(
    encodePageEvents({ cursor: 1, events: [...full, EVENT], restart: false }),
  );
  assert(!over.ok);
});

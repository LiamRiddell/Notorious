/**
 * @module
 *
 * Tests of reading a value through a schema: results, thrown errors, true or false answers,
 * JSON text, and the paths problems are reported at.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  check,
  checkJson,
  is,
  list,
  number,
  object,
  ownField,
  read,
  text,
  union,
  ValidationError,
} from "../module.ts";

const point = object({ x: number({ min: 0, max: 10 }), y: number({ min: 0, max: 10 }) });

Deno.test("check: answers the value or the first problem with its path", () => {
  assertEquals(check(point, { x: 1, y: 2 }), { ok: true, value: { x: 1, y: 2 } });
  assertEquals(check(point, { x: 1, y: 20 }, "input"), {
    ok: false,
    problem: { path: "input.y", message: "must be from 0 to 10" },
  });
});

Deno.test("check: names the value 'value' when no name is given", () => {
  const result = check(point, 3);
  assert(!result.ok);
  assertEquals(result.problem.path, "value");
});

Deno.test("read: answers the value or throws a ValidationError naming the problem", () => {
  assertEquals(read(point, { x: 0, y: 0 }), { x: 0, y: 0 });
  const error = assertThrows(() => read(point, { x: -1, y: 0 }, "block"), ValidationError);
  assertEquals(error.path, "block.x");
  assertEquals(error.message, "block.x: must be from 0 to 10");
  assertEquals(error.name, "ValidationError");
});

Deno.test("is: answers true or false and never throws", () => {
  assert(is(point, { x: 5, y: 5 }));
  assert(!is(point, { x: 5 }));
  assert(!is(point, undefined));
});

Deno.test("checkJson: reads JSON text, and text that is not JSON is a problem", () => {
  assertEquals(checkJson(point, '{"x":1,"y":1}'), { ok: true, value: { x: 1, y: 1 } });
  assertEquals(checkJson(point, "{x:1}", "budgets"), {
    ok: false,
    problem: { path: "budgets", message: "is not JSON" },
  });
  assertEquals(checkJson(point, '{"x":1,"y":11}', "budgets"), {
    ok: false,
    problem: { path: "budgets.y", message: "must be from 0 to 10" },
  });
  assertEquals(checkJson(text({ max: 1 }), ""), {
    ok: false,
    problem: { path: "value", message: "is not JSON" },
  });
});

Deno.test("check: stops at the first problem however many there are", () => {
  const many = Object.fromEntries(
    Array.from({ length: 5_000 }, (_, index) => [`field${index}`, number({ min: 0, max: 1 })]),
  );
  const schema = object(many);
  const bad = Object.fromEntries(Array.from({ length: 5_000 }, (_, index) => [`field${index}`, 9]));
  const result = check(schema, bad);
  assert(!result.ok);
  assertEquals(result.problem.path, "value.field0");
});

Deno.test("check: hostile: a getter or proxy that throws is refused, never thrown", () => {
  const getter = {
    y: 1,
    get x(): number {
      throw new Error("getter");
    },
  };
  const expected = { ok: false, problem: { path: "point", message: "could not be read" } } as const;
  assertEquals(check(point, getter, "point"), expected);
  const trap = new Proxy({}, {
    has() {
      throw new RangeError("trap");
    },
  });
  assertEquals(check(point, trap, "point"), expected);
  assert(!is(point, trap));
  const error = assertThrows(() => read(point, trap, "point"), ValidationError);
  assertEquals(error.message, "point: could not be read");
});

Deno.test("check: a union names the problem of the option that read deepest", () => {
  const playhead = union([
    object({ index: number({ min: 0, max: 9, whole: true }) }),
    object({ time: number({ min: 0, max: 9 }) }),
  ]);
  const seek = object({ at: playhead });
  assertEquals(check(seek, { at: { index: Number.NaN } }, "seek"), {
    ok: false,
    problem: { path: "seek.at.index", message: "must be a whole number" },
  });
  assertEquals(check(seek, { at: { time: 99 } }, "seek"), {
    ok: false,
    problem: { path: "seek.at.time", message: "must be from 0 to 9" },
  });
  assertEquals(check(seek, { at: {} }, "seek"), {
    ok: false,
    problem: { path: "seek.at", message: 'missing field "index"' },
  });
  // No option read past the value itself, so the union's own words stand.
  assertEquals(check(seek, { at: 3 }, "seek"), {
    ok: false,
    problem: { path: "seek.at", message: "is not in any of the accepted forms" },
  });
  const scalar = union([text({ max: 1 }), number({ min: 0, max: 1 })]);
  assertEquals(check(scalar, null).ok, false);
  assertEquals(check(list(scalar, { max: 2 }), ["a", null], "items"), {
    ok: false,
    problem: { path: "items[1]", message: "is not in any of the accepted forms" },
  });
});

Deno.test("check: a size limit is marked too large, and no other problem is", () => {
  const tooLarge = (schema: Parameters<typeof check>[0], value: unknown) => {
    const result = check(schema, value);
    return result.ok ? "ok" : result.problem.tooLarge === true;
  };
  assertEquals(tooLarge(text({ max: 3 }), "abcd"), true);
  assertEquals(tooLarge(list(number({ min: 0, max: 1 }), { max: 1 }), [0, 1]), true);
  assertEquals(
    tooLarge(object({ tags: list(text({ max: 1 }), { max: 1 }) }), { tags: ["a", "b"] }),
    true,
  );
  // A wrong kind, a short text, an out-of-range number and a pattern are not size limits.
  assertEquals(tooLarge(text({ max: 3 }), 3), false);
  assertEquals(tooLarge(text({ max: 3, min: 2 }), "a"), false);
  assertEquals(tooLarge(number({ min: 0, max: 1 }), 5), false);
  assertEquals(tooLarge(text({ max: 3, pattern: /^a+$/ }), "b"), false);
  // Boundary: exactly at the limit is read.
  assertEquals(tooLarge(text({ max: 3 }), "abc"), "ok");
});

Deno.test("check: a union reports too large when its deepest option did", () => {
  const either = union([
    object({ name: text({ max: 2 }) }),
    object({ id: number({ min: 0, max: 1 }) }),
  ]);
  const result = check(either, { name: "long" });
  assert(!result.ok);
  assertEquals(result.problem.tooLarge, true);
});

Deno.test("ownField: reads a value's own field, and nothing else", () => {
  assertEquals(ownField({ type: "ping", id: 1 }, "type"), "ping");
  assertEquals(ownField({ type: undefined }, "type"), undefined);
  assertEquals(ownField(["a"], "0"), "a");
  assertEquals(ownField({ id: 1 }, "type"), undefined);
  for (const value of VALUE_EDGES) {
    if (typeof value !== "object" || value === null) {
      assertEquals(ownField(value, "type"), undefined);
    }
  }
});

Deno.test("ownField: hostile: inherited fields, getters and throwing proxies read as undefined", async () => {
  await expectPrototypeUntouched(() => {
    assertEquals(ownField(Object.create({ type: "ping" }), "type"), undefined);
    for (const word of PROTOTYPE_WORDS) assertEquals(ownField({}, word), undefined, word);
    // A field named after the prototype is read when the value really holds it.
    assertEquals(ownField(JSON.parse('{"__proto__":1}'), "__proto__"), 1);
    let ran = false;
    const getter = Object.defineProperty({}, "type", {
      get: () => {
        ran = true;
        return "ping";
      },
    });
    assertEquals(ownField(getter, "type"), undefined);
    assert(!ran, "the getter is never run");
    const trap = new Proxy({}, {
      getOwnPropertyDescriptor: () => {
        throw new Error("no");
      },
    });
    assertEquals(ownField(trap, "type"), undefined);
  });
});

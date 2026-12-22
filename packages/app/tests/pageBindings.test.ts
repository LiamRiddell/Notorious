/**
 * @module
 * Tests for reading the functions the desktop app binds on `window.bindings`: a plain object and
 * the runtime's function-typed proxy both work, each call is made on `bindings`, and anything
 * else, hostile or broken, answers undefined without throwing.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { boundFunction } from "../src/pageBindings.ts";

/**
 * Bindings shaped as `deno desktop` gives them in WebView2: a proxy whose `typeof` is
 * "function", answering each bound name with a function.
 */
function runtimeBindings(functions: Record<string, (value: unknown) => unknown>): unknown {
  return new Proxy(function bindings() {}, {
    get: (_target, name) => typeof name === "string" ? functions[name] : undefined,
  });
}

Deno.test("page bindings: a plain object's bound function is called on the bindings", () => {
  const seen: unknown[] = [];
  const bindings = {
    notoriousRequest(this: unknown, value: unknown) {
      seen.push(this === bindings, value);
      return 7;
    },
  };
  const bound = boundFunction({ bindings }, "notoriousRequest");
  assert(bound !== undefined);
  assertEquals(bound("hello"), 7);
  assertEquals(seen, [true, "hello"]);
});

Deno.test("page bindings: the runtime's function-typed bindings are read like an object", async () => {
  const bindings = runtimeBindings({ notoriousEvents: (cursor) => Promise.resolve(cursor) });
  assertEquals(typeof bindings, "function");
  const bound = boundFunction({ bindings }, "notoriousEvents");
  assert(bound !== undefined);
  assertEquals(await bound(4), 4);
  assertEquals(boundFunction({ bindings }, "notoriousRequest"), undefined);
});

Deno.test("page bindings: no scope, no bindings or no function answers undefined", () => {
  for (const scope of [undefined, null, 0, "window", true, {}, { bindings: null }]) {
    assertEquals(boundFunction(scope, "notoriousRequest"), undefined);
  }
  for (const bound of [1, "notoriousRequest", null, {}, [], undefined]) {
    assertEquals(
      boundFunction({ bindings: { notoriousRequest: bound } }, "notoriousRequest"),
      undefined,
    );
  }
  assertEquals(boundFunction({ bindings: "notoriousRequest" }, "notoriousRequest"), undefined);
  assertEquals(boundFunction({ bindings: { notoriousRequest: () => 1 } }, ""), undefined);
});

Deno.test("page bindings: a getter that throws answers undefined instead of stopping the page", async () => {
  const scope = {
    get bindings(): unknown {
      throw new Error("gone");
    },
  };
  const bindings = new Proxy({}, {
    get: () => {
      throw new Error("gone");
    },
  });
  // What the getter threw goes to the page's watchdog.
  const heard = await reported(() => {
    assertEquals(boundFunction(scope, "notoriousRequest"), undefined);
    assertEquals(boundFunction({ bindings }, "notoriousRequest"), undefined);
  });
  assertEquals(heard.map((error) => error instanceof Error && error.message), ["gone", "gone"]);
});

Deno.test("page bindings: prototype names never find a function or touch Object.prototype", async () => {
  for (const word of PROTOTYPE_WORDS) {
    const smuggled: unknown = JSON.parse(`{"bindings": {"${word}": {"notoriousRequest": 1}}}`);
    await expectPrototypeUntouched(() => {
      assertEquals(boundFunction(smuggled, "notoriousRequest"), undefined);
      assertEquals(boundFunction(smuggled, word), undefined);
    });
  }
  // Names every object or function inherits are never bindings, even on the runtime's proxy.
  for (const name of ["toString", "constructor", "call", "apply", "bind", "hasOwnProperty"]) {
    assertEquals(boundFunction({ bindings: {} }, name), undefined, name);
    assertEquals(boundFunction({ bindings: runtimeBindings({}) }, name), undefined, name);
  }
});

/**
 * What `run` handed to the platform's `reportError`, which the page's watchdog hears: each
 * report is caught here, so none ends the test as an uncaught error.
 */
async function reported(run: () => unknown): Promise<unknown[]> {
  const heard: unknown[] = [];
  const listener = (event: Event) => {
    event.preventDefault();
    heard.push(event instanceof ErrorEvent ? event.error : event);
  };
  globalThis.addEventListener("error", listener);
  try {
    await run();
    // A report from a promise handler arrives a moment later.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    globalThis.removeEventListener("error", listener);
  }
  return heard;
}

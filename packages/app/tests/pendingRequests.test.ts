/**
 * The page's unanswered requests on their own (#269): kept and forgotten through the store,
 * at most MAX_PENDING_REQUESTS of them, read back after a reload, and anything malformed or
 * hostile an earlier page or another script left in session storage is dropped.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  MAX_PENDING_REQUESTS,
  PENDING_KEY,
  PendingRequests,
  type RequestStore,
  sessionRequestStore,
} from "../src/pendingRequests.ts";

/**
 * Session storage in memory, holding `value`.
 */
function memoryStore(value: string | null = null): RequestStore & { value: string | null } {
  const store: RequestStore & { value: string | null } = {
    value,
    read: () => store.value,
    write: (next) => {
      store.value = next;
    },
  };
  return store;
}

Deno.test("pending: kept requests outlive a reload, and the store is cleared once all are answered", () => {
  const store = memoryStore();
  const page = new PendingRequests(store);
  page.keep({ id: 1, method: "board.run", params: { board: "B" } });
  page.keep({ id: 2, method: "board.history", params: { board: "B", step: "undo" } });
  const reloaded = new PendingRequests(store);
  assertEquals(reloaded.waiting.map((request) => request.id), [1, 2]);
  reloaded.forget(1);
  reloaded.forget(1);
  reloaded.forget(99);
  reloaded.forget(2);
  assertEquals(store.value, null);
});

Deno.test("pending: at most MAX_PENDING_REQUESTS are kept, the oldest dropped first", () => {
  const store = memoryStore();
  const page = new PendingRequests(store);
  for (let id = 0; id < MAX_PENDING_REQUESTS + 50; id++) {
    page.keep({ id, method: "board.run", params: {} });
  }
  const reloaded = new PendingRequests(store).waiting;
  assertEquals(reloaded.length, MAX_PENDING_REQUESTS);
  assertEquals(reloaded[0]?.id, 50);
});

Deno.test("pending: hostile or malformed storage is dropped, never trusted", async () => {
  await expectPrototypeUntouched(() => {
    const bad = [
      "not json",
      "{}",
      "null",
      '[{"id": -1, "method": "board.run", "params": {}}]',
      '[{"id": 1.5, "method": "board.run", "params": {}}]',
      '[{"id": 1, "method": 7, "params": {}}]',
      '[{"id": 1, "method": "board.run", "params": []}]',
      '[{"id": 1, "method": "board.run", "params": {"__proto__": {"polluted": true}}}]',
      JSON.stringify(Array.from({ length: 101 }, (_, id) => ({ id, method: "m", params: {} }))),
      ...PROTOTYPE_WORDS.map((word) => `{"${word}": 1}`),
    ];
    for (const value of bad) {
      assertEquals(new PendingRequests(memoryStore(value)).waiting, [], value);
    }
  });
});

Deno.test("pending: a store that throws loses nothing but the reload", () => {
  const throwing: RequestStore = {
    read: () => {
      throw new DOMException("blocked", "SecurityError");
    },
    write: () => {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  const page = new PendingRequests(throwing);
  page.keep({ id: 1, method: "board.run", params: {} });
  assertEquals(page.waiting.length, 1);
  page.forget(1);
  assertEquals(new PendingRequests(null).waiting, []);
});

Deno.test("sessionRequestStore: reads the window's session storage, or answers null", () => {
  // A fake window whose session storage is a map.
  const items = new Map<string, string>();
  const scope = {
    sessionStorage: {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => void items.set(key, value),
      removeItem: (key: string) => void items.delete(key),
    },
  };
  const store = sessionRequestStore(scope);
  assert(store !== null);
  store.write("[]");
  assertEquals(items.get(PENDING_KEY), "[]");
  assertEquals(store.read(), "[]");
  store.write(null);
  assertEquals(items.has(PENDING_KEY), false);
  for (
    const missing of [null, undefined, 1, {}, { sessionStorage: null }, { sessionStorage: {} }]
  ) {
    assertEquals(sessionRequestStore(missing), null);
  }
  // Storage a browser blocks throws when it is reached.
  const blocked = {};
  Object.defineProperty(blocked, "sessionStorage", {
    get: () => {
      throw new DOMException("blocked", "SecurityError");
    },
  });
  assertEquals(sessionRequestStore(blocked), null);
});

Deno.test("hostile: a store that fails for anything but a refusal is thrown on", () => {
  const faulty: RequestStore = {
    read: () => {
      throw new TypeError("a fault of the page");
    },
    write: () => {},
  };
  assertThrows(() => new PendingRequests(faulty), TypeError, "a fault of the page");
  const damaged = memoryStore("{not json");
  assertEquals(new PendingRequests(damaged).waiting, [], "text that is not JSON leaves nothing");
  const blocked = {};
  Object.defineProperty(blocked, "sessionStorage", {
    get: () => {
      throw new TypeError("a fault of the page");
    },
  });
  assertThrows(() => sessionRequestStore(blocked), TypeError);
});

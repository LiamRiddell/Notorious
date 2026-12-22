import { assertEquals } from "@std/assert";
import { keepOpenThread, OPEN_THREAD_KEY, savedOpenThread } from "../overlay/openThread.ts";

/**
 * A stand-in for session storage that can refuse writes, as a full or blocked one does.
 */
function storage(refuse = false) {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (refuse) throw new DOMException("full", "QuotaExceededError");
      values.set(key, value);
    },
    removeItem: (key: string) => void values.delete(key),
  };
}

Deno.test("open thread: kept, read back when it still exists, forgotten with null", () => {
  const session = storage();
  const views = [{ id: "fb-000001-abcdef" }, { id: "fb-000002-abcdef" }];
  keepOpenThread(session, "fb-000002-abcdef");
  assertEquals(savedOpenThread(session, views), "fb-000002-abcdef");
  keepOpenThread(session, null);
  assertEquals(session.values.has(OPEN_THREAD_KEY), false);
  assertEquals(savedOpenThread(session, views), null);
});

Deno.test("open thread: a thread that is gone, a hostile value and a refusing storage open nothing and never throw", () => {
  const session = storage();
  const views = [{ id: "fb-000001-abcdef" }];
  // A cleared store: the kept id names nothing, so the list opens.
  keepOpenThread(session, "fb-000009-abcdef");
  assertEquals(savedOpenThread(session, views), null);
  // A value that is a prototype name or script-shaped text is only compared, never used as a key.
  for (const hostile of ["__proto__", "constructor", "<script>x</script>", "", "a".repeat(5_000)]) {
    keepOpenThread(session, hostile);
    assertEquals(savedOpenThread(session, views), null);
  }
  // A full or blocked storage costs only the memory of the thread.
  keepOpenThread(storage(true), "fb-000001-abcdef");
  assertEquals(savedOpenThread(storage(), []), null);
});

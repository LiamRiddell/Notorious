/**
 * Script sessions (ADR-0413 decision 16, #1776): one isolate kept for a conversation whose
 * variables survive between runs, within 16 MB, ended after five minutes idle and thirty in all,
 * when the key's scope changes, when the key is revoked or the conversation ends, when a run in it
 * fails or its process dies, never reachable from another key or conversation, and always told to
 * the next run. The isolate keeps its variables on its global, so the scripts here write them as
 * `globalThis.name`; the checker rewrites a script's own top-level declarations the same way.
 */
import { assert, assertEquals, assertFalse } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import {
  type Bindings,
  DEFAULT_LIMITS,
  IsolateLoader,
  type LoaderOptions,
  MAX_SESSION_NAME,
  type RunOptions,
  type RunResult,
} from "../module.ts";
import { until } from "./childFixtures.ts";
import { FakeBoard, WRITER } from "./fakeBindings.ts";

const LIMITS = { ...DEFAULT_LIMITS, cpuMs: 1_000, wallMs: 10_000 };

/**
 * A loader for one test, closed after it, with `options`.
 */
async function withLoader(
  options: LoaderOptions,
  body: (loader: IsolateLoader, bindings: Bindings) => Promise<void>,
): Promise<void> {
  const loader = new IsolateLoader({ spare: false, ...options });
  try {
    await body(loader, new FakeBoard().bindings(() => WRITER));
  } finally {
    await loader.close();
  }
}

/**
 * A field of a returned value, read without assuming its shape.
 */
function fieldOf(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
}

/**
 * Runs `script` in the conversation `session` of key `key`.
 */
function inSession(
  loader: IsolateLoader,
  bindings: Bindings,
  script: string,
  session: string,
  more: RunOptions = {},
): Promise<RunResult> {
  return loader.run(script, bindings, { limits: LIMITS, key: "k1", session, ...more });
}

Deno.test("a session keeps its variables from one run to the next, and says so", async () => {
  await withLoader({}, async (loader, bindings) => {
    const first = await inSession(
      loader,
      bindings,
      "globalThis.count = 1; globalThis.items = [1, 2]; globalThis.add = (n) => count += n;",
      "talk",
    );
    assert(first.ok, JSON.stringify(first.error));
    assertEquals(first.session, { continued: false, kept: true });
    assertEquals(loader.sessions, 1);
    const second = await inSession(
      loader,
      bindings,
      "add(5); items.push(3); return { count, items };",
      "talk",
    );
    assert(second.ok, JSON.stringify(second.error));
    assertEquals(second.returned, { count: 6, items: [1, 2, 3] });
    assertEquals(second.session, { continued: true, kept: true });
    // A third run sees the second's changes: one context, not a copy.
    const third = await inSession(loader, bindings, "return count", "talk");
    assertEquals(third.returned, 6);
  });
});

Deno.test("a session's run still reaches its own bindings, clock and seed", async () => {
  await withLoader({}, async (loader, bindings) => {
    const script =
      "return { boards: (await notorious.boards()).length, now: Date.now(), r: Math.random() }";
    await inSession(loader, bindings, "globalThis.x = 1", "talk", { seed: 7, now: 1_000 });
    const one = await inSession(loader, bindings, script, "talk", { seed: 7, now: 2_000 });
    const two = await inSession(loader, bindings, script, "talk", { seed: 7, now: 3_000 });
    assert(one.ok && two.ok, JSON.stringify([one.error, two.error]));
    assertEquals(one.session?.continued, true);
    // Each run has its own clock, and the same seed gives the same first number: replayable.
    assertEquals(fieldOf(one.returned, "now"), 2_000);
    assertEquals(fieldOf(two.returned, "now"), 3_000);
    assertEquals(fieldOf(one.returned, "r"), fieldOf(two.returned, "r"));
    assertEquals(fieldOf(one.returned, "boards"), 1);
  });
});

Deno.test("a run that fails ends its session, and the variables do not come back", async () => {
  await withLoader({}, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.kept = 'yes'", "talk");
    const failed = await inSession(
      loader,
      bindings,
      "globalThis.kept = 'no'; throw new Error('x')",
      "talk",
    );
    assertFalse(failed.ok);
    assertEquals(failed.session, { continued: true, kept: false, ended: "failed" });
    assertEquals(loader.sessions, 0);
    const next = await inSession(loader, bindings, "return typeof kept", "talk");
    assertEquals(next.returned, "undefined");
    // The failed run's reason was told once, in its own result, and is not told again.
    assertEquals(next.session, { continued: false, kept: true });
  });
});

Deno.test("a script session holds at most 16 MB, and a one-run isolate may hold more", async () => {
  await withLoader({}, async (loader, bindings) => {
    const hog =
      "globalThis.big = []; for (let i = 0; i < 300; i++) big.push(new Array(10000).fill(i)); return big.length";
    const plain = await loader.run(hog, bindings, { limits: LIMITS, key: "k1" });
    assert(plain.ok, JSON.stringify(plain.error));
    const kept = await inSession(loader, bindings, hog, "talk");
    assertFalse(kept.ok);
    assertEquals(kept.error?.code, "codemode.memory");
    assertEquals(kept.session, { continued: false, kept: false, ended: "failed" });
    // The loader still serves: the next run, in a session or not, runs.
    const after = await inSession(loader, bindings, "return 1 + 1", "talk");
    assertEquals(after.returned, 2);
  });
});

Deno.test("a session whose key's scope changed ends, and its variables are gone", async () => {
  await withLoader({}, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.secret = 'board 1'", "talk", { scope: "A" });
    const same = await inSession(loader, bindings, "return secret", "talk", { scope: "A" });
    assertEquals(same.returned, "board 1");
    const changed = await inSession(loader, bindings, "return typeof secret", "talk", {
      scope: "B",
    });
    assertEquals(changed.returned, "undefined");
    assertEquals(changed.session, { continued: false, kept: true, ended: "scope" });
  });
});

Deno.test("a session ends when it sits idle, and the next run is told", async () => {
  await withLoader({ sessions: { idleMs: 200 } }, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.x = 1", "talk");
    assertEquals(loader.sessions, 1);
    // The process is ended at the idle time, not at the next run.
    await until(() => loader.sessions === 0, 5_000);
    assertEquals(loader.sessionPids.length, 0);
    const next = await inSession(loader, bindings, "return typeof x", "talk");
    assertEquals(next.returned, "undefined");
    assertEquals(next.session, { continued: false, kept: true, ended: "idle" });
  });
});

Deno.test("a session ends at its total age however busy it is", async () => {
  await withLoader({ sessions: { totalMs: 600, idleMs: 5_000 } }, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.n = 0", "talk");
    let reason: string | undefined;
    for (let tries = 0; tries < 40 && reason === undefined; tries++) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      const run = await inSession(loader, bindings, "return typeof n === 'number'", "talk");
      reason = run.session?.ended;
    }
    assertEquals(reason, "age");
    assertEquals(loader.sessions <= 1, true);
  });
});

Deno.test("one conversation's session is never reachable from another conversation or key", async () => {
  await withLoader({ sessions: { max: 8 } }, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.mine = 'one'", "talk-a");
    const otherTalk = await inSession(loader, bindings, "return typeof mine", "talk-b");
    assertEquals(otherTalk.returned, "undefined");
    assertEquals(otherTalk.session?.continued, false);
    const otherKey = await inSession(loader, bindings, "return typeof mine", "talk-a", {
      key: "k2",
    });
    assertEquals(otherKey.returned, "undefined");
    assertEquals(otherKey.session?.continued, false);
    // Names that would collide if the key and the conversation were joined without care.
    await inSession(loader, bindings, "globalThis.v = 'a|bc'", "bc", { key: "a" });
    const joined = await inSession(loader, bindings, "return typeof v", "c", { key: "ab" });
    assertEquals(joined.returned, "undefined");
    const own = await inSession(loader, bindings, "return v", "bc", { key: "a" });
    assertEquals(own.returned, "a|bc");
    // The first conversation still has its own.
    const first = await inSession(loader, bindings, "return mine", "talk-a");
    assertEquals(first.returned, "one");
  });
});

Deno.test("hostile: prototype names, empty and oversized names and look-alikes keep no session", async () => {
  await withLoader({ sessions: { max: 8 } }, async (loader, bindings) => {
    for (const name of [...PROTOTYPE_WORDS, "", "x".repeat(MAX_SESSION_NAME + 1)]) {
      const run = await inSession(loader, bindings, "return 1", name);
      assert(run.ok, `${name.slice(0, 20)}: ${JSON.stringify(run.error)}`);
      // A prototype word is only a name; an empty or oversized one keeps nothing.
      const named = name.length > 0 && name.length <= MAX_SESSION_NAME;
      assertEquals(run.session?.kept, named, name.slice(0, 20));
    }
    // A session's own state cannot be reached through the words a script might try.
    await inSession(loader, bindings, "globalThis.kept = 1", "real");
    const poke = await inSession(
      loader,
      bindings,
      "return [typeof __call, typeof __done, typeof globalThis.__fail, typeof Deno]",
      "real",
    );
    assertEquals(poke.returned, ["undefined", "undefined", "undefined", "undefined"]);
    const lookAlike = `r${String.fromCodePoint(0x435)}al`;
    const other = await inSession(loader, bindings, "return typeof kept", lookAlike);
    assertEquals(other.returned, "undefined");
    assertEquals(loader.sessions >= 1, true);
  });
});

Deno.test("revoking a key or ending a conversation ends its sessions, each told to its next run", async () => {
  await withLoader({ sessions: { max: 4 } }, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.x = 1", "talk-a");
    await inSession(loader, bindings, "globalThis.x = 1", "talk-b");
    await inSession(loader, bindings, "globalThis.x = 1", "talk-a", { key: "k2" });
    assertEquals(loader.sessions, 3);
    assertEquals(loader.endSessions({ key: "k1" }), 2);
    assertEquals(loader.sessions, 1);
    const revoked = await inSession(loader, bindings, "return typeof x", "talk-a");
    assertEquals(revoked.session, { continued: false, kept: true, ended: "revoked" });
    assertEquals(loader.endSessions({ session: "talk-a" }, "ended"), 2);
    const ended = await inSession(loader, bindings, "return typeof x", "talk-a", { key: "k2" });
    assertEquals(ended.session, { continued: false, kept: true, ended: "ended" });
    assertEquals(loader.endSessions({ key: "nobody" }), 0);
  });
});

Deno.test("a run in a session already under way is refused, and the session survives", async () => {
  await withLoader({}, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.x = 1", "talk");
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const slow: Bindings = async (name, input) => {
      await gate;
      return await bindings(name, input);
    };
    const first = inSession(loader, slow, "await notorious.boards(); return x", "talk");
    await until(() => loader.active > 0, 5_000);
    const second = await inSession(loader, bindings, "return 2", "talk");
    assertFalse(second.ok);
    assertEquals(second.error?.code, "codemode.busy");
    open();
    const done = await first;
    assertEquals(done.returned, 1);
    assertEquals(done.session, { continued: true, kept: true });
  });
});

Deno.test("with every session place taken, a new conversation evicts the oldest idle one, or runs plain", async () => {
  await withLoader({ sessions: { max: 1 } }, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.x = 1", "talk-a");
    const second = await inSession(loader, bindings, "globalThis.y = 2; return 'b'", "talk-b");
    assertEquals(second.session, { continued: false, kept: true });
    assertEquals(loader.sessions, 1);
    const again = await inSession(loader, bindings, "return typeof x", "talk-a");
    // The first was evicted for the second, and told; now it evicts the second in turn.
    assertEquals(again.returned, "undefined");
    assertEquals(again.session, { continued: false, kept: true, ended: "evicted" });
    // While one is busy there is nothing to evict: the newcomer runs as a plain script.
    let open: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const slow: Bindings = async (name, input) => {
      await gate;
      return await bindings(name, input);
    };
    const busy = inSession(loader, slow, "await notorious.boards(); return 'busy'", "talk-a");
    await until(() => loader.active > 0, 5_000);
    // Another key, since a key holds one child at a time and the busy run holds this key's.
    const plain = await inSession(loader, bindings, "return 'plain'", "talk-c", { key: "k2" });
    assert(plain.ok, JSON.stringify(plain.error));
    assertEquals(plain.session, { continued: false, kept: false });
    open();
    assert((await busy).ok);
  });
});

Deno.test("fault: a session's process killed while it waits is dropped, told as lost, and the next run is served", async () => {
  await withLoader({}, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.x = 1", "talk");
    const [pid] = loader.sessionPids;
    assert(pid !== undefined);
    Deno.kill(pid, "SIGKILL");
    await until(() => loader.sessions === 0, 10_000);
    const next = await inSession(loader, bindings, "return typeof x", "talk");
    assertEquals(next.returned, "undefined");
    assertEquals(next.session, { continued: false, kept: true, ended: "lost" });
    // One-run scripts are served meanwhile, so a dead session never stops Code Mode.
    const plain = await loader.run("return 3", bindings, { limits: LIMITS, key: "k1" });
    assertEquals(plain.returned, 3);
  });
});

Deno.test("fault: a session's process killed in the middle of a run answers the run honestly", async () => {
  await withLoader({}, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.x = 1", "talk");
    const [pid] = loader.sessionPids;
    assert(pid !== undefined);
    // The kill waits for the script to be inside the isolate, asking for a binding: a run counts
    // as active as soon as it is let in, while its script is still being checked, and a process
    // killed before the run reaches it is a session lost while it waited, not one lost mid-run.
    let reached = () => {};
    const inside = new Promise<void>((resolve) => (reached = resolve));
    const never: Bindings = () => {
      reached();
      return new Promise(() => {});
    };
    const running = inSession(loader, never, "await notorious.boards(); return x", "talk");
    await inside;
    Deno.kill(pid, "SIGKILL");
    const result = await running;
    assertFalse(result.ok);
    assertEquals(result.error?.code, "codemode.isolate");
    assertEquals(result.session, { continued: true, kept: false, ended: "lost" });
    assertEquals(loader.sessions, 0);
    const next = await inSession(loader, bindings, "return typeof x", "talk");
    assertEquals(next.returned, "undefined");
    assertEquals(next.session, { continued: false, kept: true });
  });
});

Deno.test("a run past its wall time ends the session with its process, and the loader goes on", async () => {
  await withLoader({}, async (loader, bindings) => {
    await inSession(loader, bindings, "globalThis.x = 1", "talk");
    const never: Bindings = () => new Promise(() => {});
    const slow = await inSession(loader, never, "await notorious.boards()", "talk", {
      limits: { ...LIMITS, wallMs: 400 },
    });
    assertEquals(slow.error?.code, "codemode.wall-time");
    assertEquals(slow.session?.kept, false);
    assertEquals(loader.sessions, 0);
    const next = await inSession(loader, bindings, "return typeof x", "talk");
    assertEquals(next.returned, "undefined");
  });
});

Deno.test("closing the loader ends every session and its process", async () => {
  const loader = new IsolateLoader({ spare: false });
  const bindings = new FakeBoard().bindings(() => WRITER);
  await inSession(loader, bindings, "globalThis.x = 1", "talk");
  assertEquals(loader.sessions, 1);
  await loader.close();
  assertEquals(loader.sessions, 0);
  const late = await inSession(loader, bindings, "return 1", "talk");
  assertFalse(late.ok);
  assertEquals(late.error?.code, "codemode.canceled");
});

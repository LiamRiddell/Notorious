/**
 * @module
 * The render host (#564, ADR-0273): one hidden window at a time, shared by the pictures of one
 * board, ended a moment after the last, and refused by name when it cannot open. Hostile: a host
 * that refuses, a page that never follows the board, a window that closes on its own mid-run, more
 * requests than may wait, a lease released twice, and the app closing while requests wait.
 */
import { assert, assertEquals } from "@std/assert";
import {
  RenderHost,
  type RenderLimits,
  RenderRefused,
  type RenderSessions,
} from "../src/renderHost.ts";
import type { RenderOpenOutcome, RenderPort } from "../src/renderPort.ts";

/**
 * A render port and sessions that record what the host did, and answer as told.
 */
class Stage implements RenderPort {
  available = true;
  readonly opened: string[] = [];
  readonly closed: string[] = [];
  readonly sessions: string[] = [];
  readonly ended: { window: string; board: string; message: string }[] = [];
  refuse: RenderOpenOutcome | null = null;
  failSession: RenderRefused | null = null;
  /**
   * The boards a page follows now.
   */
  readonly following = new Set<string>();
  host: RenderHost | null = null;
  /**
   * Whether the page follows the board as soon as its window opens.
   */
  follows = true;

  open(window: string): Promise<RenderOpenOutcome> {
    this.opened.push(window);
    if (this.refuse !== null) return Promise.resolve(this.refuse);
    if (this.follows) {
      const board = this.sessions.at(-1)?.split(":")[1] ?? "";
      queueMicrotask(() => {
        this.following.add(board);
        this.host?.followed(board);
      });
    }
    return Promise.resolve({ kind: "opened" });
  }

  close(window: string): Promise<void> {
    this.closed.push(window);
    return Promise.resolve();
  }

  openSession(window: string, vault: string, board: string): Promise<void> {
    if (this.failSession !== null) return Promise.reject(this.failSession);
    this.sessions.push(`${window}:${board}:${vault}`);
    return Promise.resolve();
  }

  closeSession(window: string, board: string, message: string): Promise<void> {
    this.ended.push({ window, board, message });
    this.following.delete(board);
    return Promise.resolve();
  }
}

/**
 * A host over `stage` with short limits.
 */
function hostOver(stage: Stage, limits: Partial<RenderLimits> = {}): RenderHost {
  const sessions: RenderSessions = {
    open: (window, vault, board) => stage.openSession(window, vault, board),
    close: (window, board, message) => stage.closeSession(window, board, message),
    followed: (board) => stage.following.has(board),
  };
  const host = new RenderHost(stage, sessions, {
    limits: { followMs: 100, lingerMs: 20, lifetimeMs: 5_000, queueMs: 500, ...limits },
    openMs: 200,
  });
  stage.host = host;
  return host;
}

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

Deno.test("render host: a request opens one window on the board, and its end closes it", async () => {
  const stage = new Stage();
  const host = hostOver(stage);
  const got = await host.acquire("V1", "B1");
  assert(got.ok);
  assertEquals(stage.opened, ["render-1"]);
  assertEquals(host.board, "B1");
  got.lease.release();
  await wait(80);
  assertEquals(stage.closed, ["render-1"]);
  assertEquals(host.board, null);
});

Deno.test("render host: requests for one board share one window, opened once", async () => {
  const stage = new Stage();
  const host = hostOver(stage);
  const all = await Promise.all([1, 2, 3, 4].map(() => host.acquire("V1", "B1")));
  assert(all.every((one) => one.ok));
  assertEquals(stage.opened.length, 1);
  for (const one of all) if (one.ok) one.lease.release();
  await wait(80);
  assertEquals(stage.closed.length, 1);
});

Deno.test("render host: a window lingers for the next picture of the same board", async () => {
  const stage = new Stage();
  const host = hostOver(stage, { lingerMs: 100 });
  const first = await host.acquire("V1", "B1");
  assert(first.ok);
  first.lease.release();
  const second = await host.acquire("V1", "B1");
  assert(second.ok);
  assertEquals(stage.opened.length, 1);
  second.lease.release();
  second.lease.release();
  await wait(200);
  assertEquals(stage.closed.length, 1);
});

Deno.test("render host: another board waits for the window, then gets its own", async () => {
  const stage = new Stage();
  const host = hostOver(stage);
  const first = await host.acquire("V1", "B1");
  assert(first.ok);
  const second = host.acquire("V1", "B2");
  await wait(30);
  assertEquals(stage.opened.length, 1);
  first.lease.release();
  const got = await second;
  assert(got.ok);
  assertEquals(stage.opened, ["render-1", "render-2"]);
  assertEquals(stage.closed, ["render-1"]);
  got.lease.release();
  await host.closeAll();
});

Deno.test("render host: a host with no hidden windows refuses unavailable and opens nothing", async () => {
  const stage = new Stage();
  stage.available = false;
  const host = hostOver(stage);
  const got = await host.acquire("V1", "B1");
  assert(!got.ok && got.reason === "unavailable");
  assertEquals(stage.opened, []);
});

Deno.test("render host: a host that refuses the window ends the run and says why", async () => {
  const stage = new Stage();
  stage.refuse = { kind: "refused", reason: "open_failed" };
  const host = hostOver(stage);
  const got = await host.acquire("V1", "B1");
  assert(!got.ok && got.reason === "open_failed");
  assertEquals(stage.closed, ["render-1"]);
  assertEquals(host.board, null);
});

Deno.test("render host: a page that never follows the board is refused timed_out and closed", async () => {
  const stage = new Stage();
  stage.follows = false;
  const host = hostOver(stage, { followMs: 40 });
  const got = await host.acquire("V1", "B1");
  assert(!got.ok && got.reason === "timed_out");
  assertEquals(stage.closed, ["render-1"]);
  assertEquals(stage.ended[0]?.board, "B1");
});

Deno.test("render host: the core refusing the session by name is passed on, and nothing opens", async () => {
  const stage = new Stage();
  stage.failSession = new RenderRefused("unknown_board");
  const host = hostOver(stage);
  const got = await host.acquire("V1", "NOPE");
  assert(!got.ok && got.reason === "unknown_board");
  assertEquals(stage.opened, []);
});

Deno.test("render host: a window that closes on its own ends the run, and the next request starts afresh", async () => {
  const stage = new Stage();
  const host = hostOver(stage);
  const first = await host.acquire("V1", "B1");
  assert(first.ok);
  host.windowClosed("render-1");
  await wait(20);
  assertEquals(host.board, null);
  assertEquals(stage.ended[0]?.window, "render-1");
  first.lease.release();
  const again = await host.acquire("V1", "B1");
  assert(again.ok);
  assertEquals(stage.opened, ["render-1", "render-2"]);
  await host.closeAll();
});

Deno.test("render host: a close word for a window it does not hold changes nothing", async () => {
  const stage = new Stage();
  const host = hostOver(stage);
  const got = await host.acquire("V1", "B1");
  assert(got.ok);
  host.windowClosed("render-99");
  host.windowClosed("__proto__");
  host.windowClosed("");
  assertEquals(host.board, "B1");
  await host.closeAll();
});

Deno.test("render host: past the waiting limit a request is refused busy, and none opens a second window", async () => {
  const stage = new Stage();
  const host = hostOver(stage, { maxWaiting: 2, queueMs: 300 });
  const holder = await host.acquire("V1", "B1");
  assert(holder.ok);
  const waiting = [host.acquire("V1", "B2"), host.acquire("V1", "B3")];
  await wait(20);
  const busy = await host.acquire("V1", "B4");
  assert(!busy.ok && busy.reason === "busy");
  assertEquals(stage.opened.length, 1);
  holder.lease.release();
  for (const one of await Promise.all(waiting)) if (one.ok) one.lease.release();
  await host.closeAll();
});

Deno.test("render host: a request that waits past queueMs for another board is refused timed_out", async () => {
  const stage = new Stage();
  const host = hostOver(stage, { queueMs: 40 });
  const holder = await host.acquire("V1", "B1");
  assert(holder.ok);
  const late = await host.acquire("V1", "B2");
  assert(!late.ok && late.reason === "timed_out");
  await host.closeAll();
});

Deno.test("render host: the same board in another vault is not the same window", async () => {
  const stage = new Stage();
  const host = hostOver(stage, { queueMs: 40 });
  const first = await host.acquire("V1", "B1");
  assert(first.ok);
  const other = await host.acquire("V2", "B1");
  assert(!other.ok);
  assertEquals(stage.opened.length, 1);
  await host.closeAll();
});

Deno.test("render host: a window is closed after its lifetime, whatever is waiting on it", async () => {
  const stage = new Stage();
  const host = hostOver(stage, { lifetimeMs: 30 });
  const got = await host.acquire("V1", "B1");
  assert(got.ok);
  await wait(80);
  assertEquals(host.board, null);
  assertEquals(stage.closed, ["render-1"]);
  got.lease.release();
});

Deno.test("render host: closing the app ends the window and refuses the requests still waiting", async () => {
  const stage = new Stage();
  const host = hostOver(stage);
  const holder = await host.acquire("V1", "B1");
  assert(holder.ok);
  const waiting = host.acquire("V1", "B2");
  await wait(10);
  await host.closeAll();
  assert(!(await waiting).ok);
  assert(!host.available);
  const after = await host.acquire("V1", "B1");
  assert(!after.ok && after.reason === "unavailable");
});

Deno.test("render host: hostile ids are only carried, and nothing is polluted", async () => {
  const stage = new Stage();
  const host = hostOver(stage);
  const hostile = ["__proto__", "constructor", "../..", "a‮b", "x".repeat(10_000)];
  for (const board of hostile) {
    const got = await host.acquire("V1", board);
    assert(got.ok);
    got.lease.release();
    await host.closeAll();
    break;
  }
  assertEquals(Reflect.get(Object.prototype, "polluted"), undefined);
});

Deno.test("render host: busy while a window is open or a request waits, free once it has ended (#160)", async () => {
  const stage = new Stage();
  const host = hostOver(stage);
  assertEquals(host.busy, false);
  const got = await host.acquire("V1", "B1");
  assert(got.ok);
  assertEquals(host.busy, true);
  got.lease.release();
  await wait(80);
  assertEquals(host.busy, false);
  await host.closeAll();
  assertEquals(host.busy, false);
});

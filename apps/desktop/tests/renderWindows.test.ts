/**
 * @module
 * The hidden render windows of the app (#564, ADR-0273), on the headless shell: a window opens
 * hidden and bound to its own session, only a name the core makes is opened, one window at a time,
 * a window the host closes is no crash, one that closes on its own is told to the core, and the
 * page's own close and quit buttons do nothing.
 */
import { assert, assertEquals } from "@std/assert";
import { HeadlessShell } from "@notorious/shell";
import {
  LateRenderRequests,
  MAX_RENDER_WINDOWS,
  type RenderCore,
  renderEnd,
  RenderWindows,
} from "../renderWindows.ts";

/**
 * A core that records what its windows say and the window each call carried.
 */
function coreOf() {
  const calls: string[] = [];
  const closed: string[] = [];
  const core: RenderCore = {
    receive: (_message, window) => {
      calls.push(`receive:${window}`);
      return Promise.resolve(null);
    },
    next: (_cursor, window) => {
      calls.push(`next:${window}`);
      return Promise.resolve(null);
    },
    renderClosed: (window) => void closed.push(window),
  };
  return { core, calls, closed };
}

/**
 * Render windows over a headless shell.
 */
function windowsOver(shell: HeadlessShell, core: RenderCore): RenderWindows {
  return new RenderWindows({
    core,
    openWindow: (handlers, end) =>
      shell.openWindow({
        ...handlers,
        title: "Notorious render",
        width: 1280,
        height: 820,
        html: "<p>page</p>",
        hidden: true,
        bindings: {
          notoriousRequest: (message) => end.receive(message),
          notoriousEvents: (cursor) => end.next(cursor),
        },
      }),
  });
}

Deno.test("render windows: a window opens hidden, its calls carry its own name, and the host closes it", async () => {
  const shell = new HeadlessShell();
  const { core, calls, closed } = coreOf();
  const windows = windowsOver(shell, core);
  assertEquals(await windows.open("render-1"), { kind: "opened" });
  const window = shell.windows[0];
  assert(window !== undefined && window.hidden);
  await window.specification.bindings?.["notoriousRequest"]?.({});
  await window.specification.bindings?.["notoriousEvents"]?.(0);
  assertEquals(calls, ["receive:render-1", "next:render-1"]);
  await windows.close("render-1");
  assert(window.isClosed);
  await window.closed;
  assertEquals(closed, []);
  assertEquals(windows.size, 0);
});

Deno.test("render windows: only the core's names open, once each, at most one at a time", async () => {
  const shell = new HeadlessShell();
  const windows = windowsOver(shell, coreOf().core);
  const names = ["window-2", "main", "render-", "render-x", "render-1234567890", "__proto__", ""];
  for (const name of names) assertEquals((await windows.open(name)).kind, "refused", name);
  assertEquals(shell.windows.length, 0);
  assertEquals((await windows.open("render-1")).kind, "opened");
  assertEquals((await windows.open("render-1")).kind, "refused");
  assertEquals(MAX_RENDER_WINDOWS, 1);
  assertEquals((await windows.open("render-2")).kind, "refused");
  assertEquals(shell.windows.length, 1);
});

Deno.test("render windows: a window that closes on its own is told to the core, once", async () => {
  const shell = new HeadlessShell();
  const { core, closed } = coreOf();
  const windows = windowsOver(shell, core);
  await windows.open("render-1");
  shell.windows[0]?.closeBySystem();
  await new Promise((done) => setTimeout(done, 10));
  assertEquals(closed, ["render-1"]);
  assertEquals(windows.size, 0);
  await windows.close("render-1");
  assertEquals(closed, ["render-1"]);
});

Deno.test("render windows: the page's close and quit buttons do nothing", async () => {
  const shell = new HeadlessShell();
  const windows = windowsOver(shell, coreOf().core);
  await windows.open("render-1");
  const window = shell.windows[0];
  window?.pressClose();
  window?.specification.onQuitRequest?.();
  assert(window !== undefined && !window.isClosed);
  await windows.closeAll();
  assert(window.isClosed);
});

Deno.test("render windows: a shell that throws opening the window is an open_failed refusal", async () => {
  const windows = new RenderWindows({
    core: coreOf().core,
    openWindow: () => {
      throw new Error("no display");
    },
  });
  assertEquals(await windows.open("render-1"), { kind: "refused", reason: "open_failed" });
  assertEquals(windows.size, 0);
});

Deno.test("render windows: requests before the windows are bound are refused by name", async () => {
  const late = new LateRenderRequests(true);
  assertEquals(await late.open("render-1"), { kind: "refused", reason: "open_failed" });
  await late.close("render-1");
  const shell = new HeadlessShell();
  late.bind(windowsOver(shell, coreOf().core));
  assertEquals((await late.open("render-1")).kind, "opened");
});

Deno.test("render windows: the end of a window carries its name on every call", async () => {
  const { core, calls } = coreOf();
  const end = renderEnd(core, "render-7");
  await end.receive({});
  await end.next(3);
  end.announceBuild("x");
  assertEquals(calls, ["receive:render-7", "next:render-7"]);
});

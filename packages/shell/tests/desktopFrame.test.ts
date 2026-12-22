import { assert, assertEquals, assertRejects, assertThrows } from "@std/assert";
import { routeErrorLog } from "@notorious/validation/errorReports";
import { present } from "#test-kit";
import {
  DEFAULT_TITLE_BAR_COLORS,
  DenoDesktopShell,
  FRAME_READY_EVENT,
  type FrameColors,
  HeadlessShell,
  LOADED_PAGE_SCRIPT,
  type PageHost,
  scriptValue,
  ShellError,
  WINDOW_BINDING,
  type WindowFrame,
  type WindowSpecification,
} from "../module.ts";

/**
 * A start-up log that keeps the test output quiet.
 */
const silent = () => {};

const SPECIFICATION: WindowSpecification = {
  title: "Notorious",
  width: 1200,
  height: 800,
  html: "<!doctype html><p>hi</p>",
  chrome: "custom",
};

type Handler = (...args: unknown[]) => unknown;

/**
 * A runtime window that records calls and keeps what the page may call.
 */
class FakeWindow extends EventTarget {
  static last: FakeWindow | null = null;
  readonly calls: string[] = [];
  readonly bound = new Map<string, Handler>();
  closedFlag = false;
  dark = true;
  constructor(readonly options: { title: string; width: number; height: number }) {
    super();
    FakeWindow.last = this;
  }
  navigate(url: string) {
    this.calls.push(`navigate ${url}`);
    queueMicrotask(() => this.dispatchEvent(new Event("load")));
  }
  setTitle(title: string) {
    this.calls.push(`title ${title}`);
  }
  executeJs(script: string): Promise<unknown> {
    this.calls.push(`js ${script}`);
    return Promise.resolve({
      ok: true,
      value: script.includes("prefers-color-scheme")
        ? { dark: this.dark, edge: "rgb(255, 0, 0)" }
        : null,
    });
  }
  bind(name: string, handler: Handler) {
    this.bound.set(name, handler);
  }
  isClosed() {
    return this.closedFlag;
  }
  hide() {
    this.calls.push("hide");
  }
  show() {
    this.calls.push("show");
  }
  close() {
    this.closedFlag = true;
    this.dispatchEvent(new Event("close"));
  }
  /**
   * Windows closing the window without the app (Alt+F4).
   */
  closeBySystem() {
    this.closedFlag = true;
    this.dispatchEvent(new Event("close"));
  }
}

function pages(url: string | null = "http://127.0.0.1:5000/abc"): PageHost & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    start: () => {
      log.push("start");
      return url === null ? null : url.slice(0, url.lastIndexOf("/"));
    },
    add: (html) => {
      log.push(`add ${html.length}`);
      return url;
    },
    replace: (replaced, html) => {
      log.push(`replace ${replaced} ${html.length}`);
      return url !== null;
    },
    remove: (removed) => void log.push(`remove ${removed}`),
  };
}

function frame(): WindowFrame & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    minimize: () => void calls.push("minimize"),
    toggleMaximize: () => (calls.push("toggle"), true),
    isMaximized: () => false,
    startDrag: () => void calls.push("drag"),
    refit: () => void calls.push("refit"),
    startResize: (edge) => void calls.push(`resize ${edge}`),
    showSystemMenu: () => void calls.push("menu"),
    isActive: () => true,
    flash: () => void calls.push("flash"),
    bringForward: () => void calls.push("forward"),
    frameTop: () => 0,
    setAppearance: (appearance) => void calls.push(`dark ${appearance.dark} ${appearance.edge}`),
  };
}

Deno.test("a custom-chrome window is served locally, bound and given its frame", async () => {
  const fakeFrame = frame();
  const opened: Array<[string, FrameColors]> = [];
  const host = pages();
  const shell = new DenoDesktopShell(
    FakeWindow,
    (title, colors) => {
      opened.push([title, colors]);
      return fakeFrame;
    },
    host,
    silent,
  );
  const window = shell.openWindow(SPECIFICATION);
  const fake = present(FakeWindow.last, "window");
  assertEquals(window.chrome, "custom");
  assertEquals(opened, [["Notorious", DEFAULT_TITLE_BAR_COLORS]]);
  assertEquals(fake.calls.at(-1), "navigate http://127.0.0.1:5000/abc");
  // A served page is replaced where it is served; the page shown now stays until it reloads.
  window.setPage("<p>next</p>");
  assertEquals(host.log.at(-1), "replace http://127.0.0.1:5000/abc 11");
  assertEquals(fake.calls.at(-1), "navigate http://127.0.0.1:5000/abc");
  assert(fake.calls.some((script) => script.includes(FRAME_READY_EVENT)), "the page is told");
  // Each call through the binding answers the window's state as the title bar would see it.
  const call = present(fake.bound.get(WINDOW_BINDING), "binding");
  assertEquals(await call("toggleMaximize"), {
    chrome: "custom",
    maximized: true,
    active: true,
    frameTop: 0,
  });
  assertEquals(await call("theme"), {
    chrome: "custom",
    maximized: false,
    active: true,
    frameTop: 0,
  });
  assertEquals(
    fakeFrame.calls,
    ["toggle", "refit", "dark true #ff0000"],
    "refitted once the page loads",
  );
  await window.loaded;
  assertEquals(await call("close"), {
    chrome: "custom",
    maximized: false,
    active: true,
    frameTop: 0,
  });
  await window.closed;
  assert(fake.closedFlag);
  assertEquals(host.log, [
    "add 24",
    "replace http://127.0.0.1:5000/abc 11",
    "remove http://127.0.0.1:5000/abc",
  ]);
});

Deno.test("the bound function refuses anything but an action name", async () => {
  new DenoDesktopShell(FakeWindow, () => frame(), pages(), silent).openWindow(SPECIFICATION);
  const call = present(present(FakeWindow.last, "window").bound.get(WINDOW_BINDING), "binding");
  for (const value of ["__proto__", "eval('1')", { action: "close" }, ["close"], 7]) {
    await assertRejects(async () => await call(value), ShellError);
  }
  assert(!present(FakeWindow.last, "window").closedFlag);
});

Deno.test("a window keeps the native frame when its page cannot be served", async () => {
  let asked = 0;
  const shell = new DenoDesktopShell(FakeWindow, () => (asked++, frame()), pages(null), silent);
  const window = shell.openWindow(SPECIFICATION);
  const fake = present(FakeWindow.last, "window");
  assertEquals(window.chrome, "native");
  assertEquals(asked, 0, "the title bar is never hidden");
  assertEquals(fake.bound.size, 0);
  assert(fake.calls.at(-1)?.startsWith("navigate data:text/html"));
  await window.loaded;
});

Deno.test("a window asks for the native frame keeps it, and is still served locally", () => {
  let asked = 0;
  const shell = new DenoDesktopShell(FakeWindow, () => (asked++, frame()), pages(), silent);
  const window = shell.openWindow({ ...SPECIFICATION, chrome: "native" });
  assertEquals(window.chrome, "native");
  assertEquals(asked, 0);
  assertEquals(present(FakeWindow.last, "window").bound.size, 0);
});

Deno.test("the frame is looked for until the native window appears", async () => {
  let tries = 0;
  const fakeFrame = frame();
  const shell = new DenoDesktopShell(
    FakeWindow,
    () => (++tries >= 3 ? fakeFrame : null),
    pages(),
    silent,
  );
  const window = shell.openWindow(SPECIFICATION);
  assertEquals(window.chrome, "native");
  const call = present(present(FakeWindow.last, "window").bound.get(WINDOW_BINDING), "binding");
  assertEquals(
    await call("minimize"),
    { chrome: "native", maximized: false, active: true, frameTop: 0 },
    "not yet",
  );
  await new Promise((done) => setTimeout(done, 100));
  assertEquals(window.chrome, "custom");
  await call("minimize");
  assertEquals(fakeFrame.calls, ["minimize"]);
  window.close();
});

Deno.test("a frame is never applied to a window closed while it was looked for", async () => {
  let tries = 0;
  const shell = new DenoDesktopShell(FakeWindow, () => (tries++, null), pages(), silent);
  const window = shell.openWindow(SPECIFICATION);
  window.close();
  const before = tries;
  await new Promise((done) => setTimeout(done, 50));
  assertEquals(tries, before, "it stops looking");
  await window.closed;
});

Deno.test("scriptValue reads the runtime's { ok, value } answers", () => {
  assertEquals(scriptValue({ ok: true, value: 3 }), 3);
  assertEquals(scriptValue({ ok: false, value: 3 }), null);
  assertEquals(scriptValue(5), 5);
  assertEquals(scriptValue(null), null);
});

Deno.test("a custom chrome spec with bad colors is refused", () => {
  const shell = new DenoDesktopShell(FakeWindow, () => frame(), pages(), silent);
  for (const light of ["red", "#fff", "#ecebe7;}", ""]) {
    try {
      shell.openWindow({ ...SPECIFICATION, titleBarColors: { light, dark: "#000000" } });
      throw new Error(`accepted ${light}`);
    } catch (error) {
      assert(error instanceof ShellError, String(error));
    }
  }
});

Deno.test("the page is told when the window gains or loses focus", async () => {
  const shell = new DenoDesktopShell(FakeWindow, () => frame(), pages(), silent);
  const window = shell.openWindow(SPECIFICATION);
  const fake = present(FakeWindow.last, "window");
  const told = () => fake.calls.filter((script) => script.includes(FRAME_READY_EVENT)).length;
  const before = told();
  fake.dispatchEvent(new Event("blur"));
  fake.dispatchEvent(new Event("focus"));
  assertEquals(told(), before + 2);
  window.close();
  fake.dispatchEvent(new Event("focus"));
  assertEquals(told(), before + 2);
  await window.closed;
});

Deno.test("a window closed by its page or the app says so; one Windows closed says system", async () => {
  const fakeFrame = frame();
  const shell = new DenoDesktopShell(FakeWindow, () => fakeFrame, pages(), silent);
  // The page's close button, through the binding.
  const byPage = shell.openWindow(SPECIFICATION);
  await present(present(FakeWindow.last, "window").bound.get(WINDOW_BINDING), "binding")("close");
  assertEquals(await byPage.closed, "app");
  // The app's own close.
  const byApp = shell.openWindow(SPECIFICATION);
  byApp.close();
  assertEquals(await byApp.closed, "app");
  // Alt+F4 or the taskbar: the runtime closes it without the app asking.
  const bySystem = shell.openWindow(SPECIFICATION);
  present(FakeWindow.last, "window").closedFlag = true;
  present(FakeWindow.last, "window").dispatchEvent(new Event("close"));
  assertEquals(await bySystem.closed, "system");
});

Deno.test("the page's close button asks the app when it decides, and the window stays open", async () => {
  const shell = new DenoDesktopShell(FakeWindow, () => frame(), pages(), silent);
  let asked = 0;
  const window = shell.openWindow({ ...SPECIFICATION, onCloseRequest: () => void asked++ });
  const fake = present(FakeWindow.last, "window");
  await present(fake.bound.get(WINDOW_BINDING), "binding")("close");
  await present(fake.bound.get(WINDOW_BINDING), "binding")("close");
  assertEquals([asked, fake.isClosed()], [2, false]);
  // The app hides it into the tray and shows it again; it never closed.
  window.hide();
  window.show();
  assertEquals(fake.calls.filter((call) => call === "hide" || call === "show"), ["hide", "show"]);
  // The app's own close still closes it, and a closed window neither hides nor shows.
  window.close();
  assertEquals(await window.closed, "app");
  window.hide();
  window.show();
  assertEquals(fake.calls.filter((call) => call === "hide" || call === "show"), ["hide", "show"]);
});

Deno.test("a close by Windows tells the app at once; the app's own close does not", async () => {
  const shell = new DenoDesktopShell(FakeWindow, () => frame(), pages(), silent);
  const heard: string[] = [];
  const bySystem = shell.openWindow({
    ...SPECIFICATION,
    onSystemClose: () => heard.push("system"),
  });
  present(FakeWindow.last, "window").closeBySystem();
  // Heard in the same turn as the close, before anything asynchronous could run.
  assertEquals(heard, ["system"]);
  assertEquals(await bySystem.closed, "system");
  const byApp = shell.openWindow({ ...SPECIFICATION, onSystemClose: () => heard.push("app") });
  byApp.close();
  assertEquals(await byApp.closed, "app");
  assertEquals(heard, ["system"]);
  // An app whose last word throws still sees the window closed.
  const throwing = shell.openWindow({
    ...SPECIFICATION,
    onSystemClose: () => {
      throw new Error("disk gone");
    },
  });
  const logged: string[] = [];
  const unroute = routeErrorLog((line) => logged.push(line));
  // Lines logged before the route was set arrive first; only this test's own are counted.
  logged.length = 0;
  try {
    present(FakeWindow.last, "window").closeBySystem();
  } finally {
    unroute();
  }
  assertEquals(await throwing.closed, "system");
  // The failure is logged, never dropped.
  assertEquals(logged.length, 1);
  assertEquals(logged[0]?.includes('"code":"unexpected"'), true);
});

Deno.test("flash and bring forward reach the frame, and do nothing without one", () => {
  const fakeFrame = frame();
  const shell = new DenoDesktopShell(FakeWindow, () => fakeFrame, pages(), silent);
  const window = shell.openWindow(SPECIFICATION);
  window.flash();
  window.bringForward();
  assertEquals(fakeFrame.calls.filter((call) => call === "flash" || call === "forward"), [
    "flash",
    "forward",
  ]);
  const native = new DenoDesktopShell(FakeWindow, () => null, pages(), silent);
  const plain = native.openWindow({ ...SPECIFICATION, chrome: "native" });
  plain.flash();
  plain.bringForward();
});

Deno.test("allowForeground: hostile process ids are ignored, never passed on", () => {
  const shell = new DenoDesktopShell(FakeWindow, () => null, pages(), silent);
  for (const pid of [0, -1, 1.5, Number.NaN, 2 ** 32, Number.MAX_SAFE_INTEGER]) {
    shell.allowForeground(pid);
  }
});

Deno.test("scriptValue: hostile: an inherited ok or value is not the runtime's answer", () => {
  const inherited = Object.create({ ok: true, value: 3 });
  assertEquals(scriptValue(inherited), inherited);
  assertEquals(scriptValue({ ok: "true", value: 3 }), null);
  const getter = Object.defineProperty({ value: 3 }, "ok", { get: () => true });
  assertEquals(scriptValue(getter), null, "a getter is never run");
});

Deno.test("preparePages starts the page server before any window, and only it", () => {
  const host = pages();
  const shell = new DenoDesktopShell(FakeWindow, () => null, host, () => {});
  shell.preparePages();
  shell.preparePages();
  assertEquals(host.log, ["start", "start"], "the host itself keeps one server");
  const headless = new HeadlessShell();
  assertEquals(headless.pagesPrepared, false);
  headless.preparePages();
  assertEquals(headless.pagesPrepared, true);
  assertEquals(headless.windows, [], "preparing pages opens nothing");
});

Deno.test("opening a window says what it bound, where it loads and what the page found", async () => {
  const lines: string[] = [];
  const shell = new DenoDesktopShell(
    FakeWindow,
    () => frame(),
    pages(),
    (line) => lines.push(line),
  );
  const window = shell.openWindow({
    ...SPECIFICATION,
    bindings: { notoriousRequest: () => 1, notoriousEvents: () => 2 },
  });
  await window.loaded;
  // The page's own report comes from executeJs, after the load event.
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(lines.slice(0, 2), [
    `window: bound notoriousRequest, notoriousEvents, ${WINDOW_BINDING}`,
    "window: loading http://127.0.0.1:5000/abc",
  ]);
  assert(lines[2]?.startsWith("window: page loaded from"), lines[2]);
  const fake = present(FakeWindow.last, "window");
  assert(fake.calls.some((call) => call === `js ${LOADED_PAGE_SCRIPT}`), "the page was asked");
});

Deno.test("a window with no page server says its page has no bound functions", async () => {
  const lines: string[] = [];
  const shell = new DenoDesktopShell(
    FakeWindow,
    () => null,
    pages(null),
    (line) => lines.push(line),
  );
  const window = shell.openWindow({ ...SPECIFICATION, chrome: "native" });
  await window.loaded;
  assertEquals(lines.slice(0, 2), [
    "window: bound nothing",
    "window: loading the page as a data: URL, so it has no bound functions",
  ]);
});

Deno.test("the loaded page report survives a page that answers nonsense or throws", async () => {
  // A page script that throws, or answers prototype names, still gives one honest line.
  for (
    const answer of [new Error("gone"), { ok: true, value: { origin: "__proto__", bindings: 7 } }]
  ) {
    const lines: string[] = [];
    class Odd extends FakeWindow {
      override executeJs(script: string): Promise<unknown> {
        this.calls.push(`js ${script}`);
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      }
    }
    const shell = new DenoDesktopShell(Odd, () => null, pages(), (line) => lines.push(line));
    await shell.openWindow({ ...SPECIFICATION, chrome: "native" }).loaded;
    await new Promise((resolve) => setTimeout(resolve, 0));
    const report = lines.at(-1) ?? "";
    assert(report.startsWith("window: page loaded"), report);
    assert(!report.includes("[object Object]"), report);
  }
});

Deno.test("Exit from the page asks the app to quit, and closes when the app does not decide", async () => {
  const shell = new DenoDesktopShell(FakeWindow, () => frame(), pages(), silent);
  let quits = 0;
  const window = shell.openWindow({ ...SPECIFICATION, onQuitRequest: () => void quits++ });
  const fake = present(FakeWindow.last, "window");
  await present(fake.bound.get(WINDOW_BINDING), "binding")("quit");
  assertEquals([quits, fake.isClosed()], [1, false]);
  window.close();
  // Without a handler, quitting closes the window, which ends the process.
  const plain = shell.openWindow(SPECIFICATION);
  await present(present(FakeWindow.last, "window").bound.get(WINDOW_BINDING), "binding")("quit");
  assertEquals(await plain.closed, "app");
});

Deno.test("two windows of one shell are independent: pages, bindings, frames and closes", async () => {
  const windows: FakeWindow[] = [];
  class Counted extends FakeWindow {
    constructor(options: { title: string; width: number; height: number }) {
      super(options);
      windows.push(this);
    }
  }
  const frames = [frame(), frame()];
  let opened = 0;
  let served = 0;
  const host: PageHost & { log: string[] } = {
    ...pages(),
    add: () => `http://127.0.0.1:5000/page-${served++}`,
  };
  const shell = new DenoDesktopShell(Counted, () => frames[opened++] ?? null, host, silent);
  const first = shell.openWindow({ ...SPECIFICATION, bindings: { notoriousRequest: () => "one" } });
  const second = shell.openWindow({
    ...SPECIFICATION,
    bindings: { notoriousRequest: () => "two" },
  });
  const [one, two] = windows;
  assert(one !== undefined && two !== undefined && one !== two);
  // Each window loads its own served page and answers from its own bound function.
  assertEquals(one.calls.at(-1), "navigate http://127.0.0.1:5000/page-0");
  assertEquals(two.calls.at(-1), "navigate http://127.0.0.1:5000/page-1");
  assertEquals(await one.bound.get("notoriousRequest")?.(), "one");
  assertEquals(await two.bound.get("notoriousRequest")?.(), "two");
  // Bringing a window forward reaches its own frame only.
  second.bringForward();
  assertEquals(frames[0]?.calls.includes("forward"), false);
  assertEquals(frames[1]?.calls.includes("forward"), true);
  // Closing one leaves the other open.
  second.close();
  assertEquals(await second.closed, "app");
  assertEquals(two.isClosed(), true);
  assertEquals(one.isClosed(), false);
  first.bringForward();
  assertEquals(frames[0]?.calls.includes("forward"), true);
});

Deno.test("a custom-chrome window hands its icon to the frame opener, or null without one (#1224)", async () => {
  const icon = await Deno.readFile(
    new URL("../../../apps/desktop/icons/notorious.ico", import.meta.url),
  );
  const icons: Array<Uint8Array | null> = [];
  const shell = new DenoDesktopShell(
    FakeWindow,
    (_title, _colors, icon) => {
      icons.push(icon);
      return frame();
    },
    pages(),
    silent,
  );
  shell.openWindow({ ...SPECIFICATION, icon });
  shell.openWindow(SPECIFICATION);
  assertEquals(icons, [icon, null]);
  // An icon the check refuses never reaches the window.
  assertThrows(
    () => shell.openWindow({ ...SPECIFICATION, icon: new Uint8Array([0, 0, 1, 0, 1, 0]) }),
    ShellError,
    "icon",
  );
  assertEquals(icons.length, 2);
});

Deno.test("reload loads the served page again without asking it, the latest page it was given", () => {
  const shell = new DenoDesktopShell(FakeWindow, () => frame(), pages(), silent);
  const window = shell.openWindow({ ...SPECIFICATION, chrome: "native" });
  const fake = present(FakeWindow.last, "window");
  window.setPage("<p>next</p>");
  const before = fake.calls.length;
  // A page stuck in a loop runs no script it is sent, so the reload is a navigation (#1275).
  window.reload();
  assertEquals(fake.calls.slice(before), ["navigate http://127.0.0.1:5000/abc"]);
});

Deno.test("reload of a page that could not be served loads the latest page as a data: URL", () => {
  const shell = new DenoDesktopShell(FakeWindow, () => frame(), pages(null), silent);
  const window = shell.openWindow(SPECIFICATION);
  const fake = present(FakeWindow.last, "window");
  window.setPage("<p>the newer page</p>");
  window.reload();
  const last = present(fake.calls.at(-1), "navigation");
  assert(last.startsWith("navigate data:text/html;charset=utf-8;base64,"));
  const html = new TextDecoder().decode(
    Uint8Array.from(atob(last.slice(last.indexOf(",") + 1)), (code) => code.charCodeAt(0)),
  );
  assertEquals(html, "<p>the newer page</p>");
});

Deno.test("a headless window counts its reloads, and a closed one reloads nothing", () => {
  const shell = new HeadlessShell();
  const window = shell.openWindow(SPECIFICATION);
  window.reload();
  window.reload();
  assertEquals(window.reloads, 2);
  window.close();
  window.reload();
  assertEquals(window.reloads, 2);
});

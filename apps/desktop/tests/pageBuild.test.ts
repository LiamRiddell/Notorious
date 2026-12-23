/**
 * @module
 * Tests for keeping each window's page on the build the core serves (#300, ADR-0047): the
 * page source reads a rebuilt bundle only once it is whole, the bridge tells a page which build
 * the core serves, every open window is handed the new page, and a page from another build
 * reloads instead of failing against a core it no longer matches.
 */
import { assert, assertEquals, assertNotEquals, assertRejects } from "@std/assert";
import { join, toFileUrl } from "@std/path";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import { Bridge, type BuildHost, BuildWatch } from "@notorious/app/coreClient";
import {
  CORE_EVENTS,
  PAGE_BUILD_PATTERN,
  PAGE_FONTS_BINDING,
  PAGE_SECOND_SCRIPT_BINDING,
} from "@notorious/protocol";
import { HeadlessShell } from "@notorious/shell";
import { MemoryAppState, newId } from "@notorious/vault";
import { check } from "@notorious/validation";
import { AppCore, PageBridge } from "@notorious/core";
import { type PageAssets, pageBuild } from "../ui/appPage.ts";
import { PageSource, PLATFORM_TIMERS, type SettleTimers } from "../ui/pageSource.ts";
import { readFontManifestText } from "../ui/fontFiles.ts";
import { windowOpener } from "../window.ts";
import { cursorNow, follow, nextEvent } from "@notorious/core/testing";

/**
 * A bundle whose script is `script`.
 */
function bundle(script: string): PageAssets {
  return { script, second: "console.log('second')", styles: "body {}" };
}

/**
 * Waits until `done` holds, failing after two seconds.
 */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let tries = 0; tries < 200; tries++) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/**
 * A page source over a bundle the test can change, and a counter of reads.
 */
async function changeableSource(): Promise<{
  source: PageSource;
  use(assets: PageAssets | Error): void;
  reads(): number;
}> {
  let current: PageAssets | Error = bundle("console.log(1)");
  let reads = 0;
  const source = await PageSource.open({
    read: () => {
      reads++;
      return current instanceof Error ? Promise.reject(current) : Promise.resolve(current);
    },
    make: (assets) => Promise.resolve(`<!doctype html><script>${assets.script}</script>`),
  });
  return { source, use: (assets) => (current = assets), reads: () => reads };
}

/**
 * A core with no vault open, and a bridge to it that serves `build`.
 */
async function withCore(
  build: () => string,
  run: (core: AppCore, bridge: PageBridge) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: "notorious-build-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  const bridge = new PageBridge(core, { build });
  try {
    await run(core, bridge);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
}

/**
 * A page host that records the reload instead of reloading.
 */
function pageHost(build: string | null): BuildHost & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    build,
    announce: () => void log.push("announce"),
    reloadAfter: () => void log.push("reload"),
  };
}

Deno.test("page source: the same bundle read again is no change", async () => {
  const { source, reads } = await changeableSource();
  const heard: string[] = [];
  source.onChange((page) => heard.push(page.build));
  assertEquals(await source.refresh(), false);
  assertEquals(heard, []);
  assertEquals(reads(), 2);
  assert(PAGE_BUILD_PATTERN.test(source.build));
  await source.close();
});

Deno.test("page source: a new bundle is served and every listener hears it once", async () => {
  const { source, use } = await changeableSource();
  const first = source.build;
  const heard: string[] = [];
  const stop = source.onChange((page) => heard.push(page.build));
  source.onChange((page) => heard.push(`second ${page.html.length}`));
  use(bundle("console.log(2)"));
  assertEquals(await source.refresh(), true);
  assertNotEquals(source.build, first);
  assertEquals(source.build, await pageBuild(bundle("console.log(2)")));
  assertEquals(source.html, "<!doctype html><script>console.log(2)</script>");
  assertEquals(heard, [source.build, "second 46"]);
  stop();
  use(bundle("console.log(3)"));
  assertEquals(await source.refresh(), true);
  assertEquals(heard.length, 3, "a stopped listener hears nothing more");
  await source.close();
});

Deno.test("page source: a bundle that cannot be read keeps the page served now", async () => {
  const { source, use } = await changeableSource();
  const { build, html } = source;
  use(new Error("page.js is half written"));
  assertEquals(await source.refresh(), false);
  assertEquals([source.build, source.html], [build, html]);
  await source.close();
});

Deno.test("page source: refreshes run one at a time, in order", async () => {
  const { source, use } = await changeableSource();
  const heard: string[] = [];
  source.onChange((page) => heard.push(page.html));
  use(bundle("a"));
  const first = source.refresh();
  use(bundle("b"));
  const second = source.refresh();
  // Both refreshes read after the second bundle was set, so only the first finds a change.
  assertEquals(await Promise.all([first, second]), [true, false]);
  assertEquals(heard, ["<!doctype html><script>b</script>"]);
  await source.close();
});

/**
 * A settle timer the test fires by hand, so how many events make a burst never depends on how fast
 * the machine is: the timer runs only when `fire` says, and counts what it was asked to do.
 */
class ManualTimers implements SettleTimers {
  /**
   * How many times a timer was set.
   */
  sets = 0;
  /**
   * The delay of the last timer set.
   */
  delay = -1;
  #pending = new Map<number, () => void>();

  set(callback: () => void, milliseconds: number): unknown {
    this.sets++;
    this.delay = milliseconds;
    this.#pending.set(this.sets, callback);
    return this.sets;
  }

  clear(handle: unknown): void {
    if (typeof handle === "number") this.#pending.delete(handle);
  }

  /**
   * How many timers are waiting to fire.
   */
  get waiting(): number {
    return this.#pending.size;
  }

  /**
   * Fires every waiting timer, as the settle time passing would.
   */
  fire(): void {
    const due = [...this.#pending.values()];
    this.#pending.clear();
    for (const callback of due) callback();
  }
}

Deno.test("page source: watching reads the bundle once its ready marker is written", async () => {
  const folder = await Deno.makeTempDir({ prefix: "notorious-generated-" });
  const script = join(folder, "page.js");
  const marker = join(folder, "page.ready");
  await Deno.writeTextFile(script, "console.log(1)");
  let reads = 0;
  const source = await PageSource.open({
    read: async () => {
      reads++;
      return bundle(await Deno.readTextFile(script));
    },
    make: (assets) => Promise.resolve(assets.script),
  });
  const heard: string[] = [];
  source.onChange((page) => heard.push(page.html));
  // Every watcher the source starts is counted, and the paths of the events it has finished with
  // are listed, so the test waits for the source to have dealt with an event instead of for a time
  // to pass. A generator resumes only when the source asks for the next event.
  const watchFileSystem = Deno.watchFs;
  let watchers = 0;
  const dealtWith: string[] = [];
  Deno.watchFs = (...args: Parameters<typeof Deno.watchFs>) => {
    watchers++;
    const real = watchFileSystem(...args);
    return new Proxy(real, {
      get(target, property) {
        if (property === Symbol.asyncIterator) {
          return async function* () {
            for await (const event of target) {
              yield event;
              dealtWith.push(...event.paths.map((path) => join(path)));
            }
          };
        }
        const value: unknown = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  };
  const timers = new ManualTimers();
  try {
    assert(source.watch(toFileUrl(marker), 20, timers));
    assert(source.watch(toFileUrl(marker), 20, timers));
    assertEquals(watchers, 1, "watching twice starts no second watcher");
    // The script alone is not the bundle finished: nothing is read until the marker. The source has
    // dealt with the script's event before anything is checked.
    await Deno.writeTextFile(script, "console.log(2)");
    await until(() => dealtWith.includes(join(script)), "the script's event");
    assertEquals([reads, timers.sets], [1, 0], "no read and no timer for the script alone");
    // A burst of marker writes sets and resets one timer; it never fires by itself, so the burst is
    // one however slowly the writes land.
    for (let index = 0; index < 5; index++) {
      const before = dealtWith.filter((path) => path === join(marker)).length;
      await Deno.writeTextFile(marker, String(index));
      await until(
        () => dealtWith.filter((path) => path === join(marker)).length > before,
        "the marker event",
      );
    }
    assertEquals([reads, timers.waiting, timers.delay], [1, 1, 20], "one timer for the burst");
    // The settle time passes: one read, whatever the burst held.
    timers.fire();
    await until(() => heard.length === 1, "the new page");
    assertEquals(heard, ["console.log(2)"]);
    assertEquals(reads, 2);
  } finally {
    Deno.watchFs = watchFileSystem;
    await source.close();
    await Deno.remove(folder, { recursive: true });
  }
});

Deno.test("page source: the platform timers fire once, a cleared one never, and a handle that is not a timer is ignored", async () => {
  let fired = 0;
  const kept = PLATFORM_TIMERS.set(() => fired++, 1);
  const dropped = PLATFORM_TIMERS.set(() => fired += 100, 1);
  PLATFORM_TIMERS.clear(dropped);
  // Hostile handles: nothing a person or a test could pass in may throw or end another timer.
  for (const handle of [undefined, null, "1", {}, [], ...PROTOTYPE_WORDS, Number.NaN]) {
    PLATFORM_TIMERS.clear(handle);
  }
  await new Promise((resolve) => setTimeout(resolve, 30));
  assertEquals(fired, 1, "the kept timer fired once and the cleared one never");
  PLATFORM_TIMERS.clear(kept);
});

Deno.test("page bridge: the app topic says which build the core serves, after its snapshot", async () => {
  const build = await pageBuild(bundle("console.log(1)"));
  await withCore(() => build, async (_core, bridge) => {
    const cursor = await cursorNow(bridge);
    await follow(bridge, "app");
    const { events } = await bridge.next(cursor);
    // The app may also say it changed while it settles, which depends on the machine's speed.
    const told = events.slice(0, 2);
    assertEquals(told.map((event) => event.name), ["app.snapshot", "app.build"]);
    assertEquals(told[1]?.data, { build });
    assertEquals(told.map((event) => event.seq), [1, 2]);
    assert(events.slice(2).every((event) => event.name === "app.changed"), "nothing else follows");
    // Each event's data fits its published schema.
    const schema = CORE_EVENTS.get("app.build")?.data;
    assert(schema !== undefined && check(schema, events[1]?.data).ok);
  });
});

Deno.test("page bridge: a build is told only to a page that follows the app topic", async () => {
  const build = await pageBuild(bundle("console.log(1)"));
  const newer = await pageBuild(bundle("console.log(2)"));
  await withCore(() => build, async (_core, bridge) => {
    bridge.announceBuild(newer);
    const cursor = await cursorNow(bridge);
    assertEquals(cursor, 0, "nothing is queued for a topic no one follows");
    await follow(bridge, "app");
    const after = await cursorNow(bridge);
    bridge.announceBuild(newer);
    const announced = await nextEvent(bridge, after, "app.build");
    assertEquals(announced.data, { build: newer });
    // The app may say it changed in between while it settles, which depends on the machine's speed.
    assert(announced.seq > after, "the build is told after the page followed");
  });
});

Deno.test("page bridge: a core that serves no page sends no build", async () => {
  const root = await Deno.makeTempDir({ prefix: "notorious-build-" });
  const core = await AppCore.start(
    { appState: new MemoryAppState(), person: "Sam", defaultLocation: root },
    () => newId(),
  );
  const bridge = new PageBridge(core);
  try {
    await follow(bridge, "app");
    const { events } = await bridge.next(0);
    // The app may also say it changed while it settles (a first update check, the rates), which
    // depends on the machine's speed; what this core must never send is a build.
    assertEquals(events[0]?.name, "app.snapshot");
    assertEquals(events.filter((event) => event.name === "app.build"), []);
  } finally {
    bridge.close();
    await core.close();
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test("a page from another build reloads instead of failing", async () => {
  const pageBuilt = await pageBuild(bundle("console.log('old page')"));
  const coreBuilt = await pageBuild(bundle("console.log('new page')"));
  await withCore(() => coreBuilt, async (_core, bridge) => {
    // The page's own side of the bridge, as the window runs it, over the core's bridge.
    const page = new Bridge({
      notoriousRequest: (message) => bridge.receive(message),
      notoriousEvents: (cursor) => bridge.next(cursor),
    });
    const old = pageHost(pageBuilt);
    const current = pageHost(coreBuilt);
    const watches = [new BuildWatch(old), new BuildWatch(current)];
    const stop = await page.subscribe("app", (event) => {
      for (const watch of watches) watch.hear(event);
    });
    await until(() => old.log.length === 2, "the old page to reload");
    assertEquals(old.log, ["announce", "reload"]);
    assertEquals(current.log, [], "a page of the core's own build stays");
    stop();
    page.stop();
  });
});

Deno.test("a rebuilt page reaches every open window, then each page hears its build", async () => {
  const { source, use } = await changeableSource();
  await withCore(() => source.build, async (_core, bridge) => {
    const shell = new HeadlessShell();
    const open = windowOpener(shell, bridge, source);
    const closed = [open(), open(), open()][2];
    assert(closed !== undefined);
    assertEquals(shell.windows[0]?.specification.html, source.html);
    closed.close();
    await closed.closed;
    await follow(bridge, "app");
    const cursor = await cursorNow(bridge);
    use(bundle("console.log('rebuilt')"));
    assertEquals(await source.refresh(), true);
    // The windows load the new page next; the closed one is left alone.
    const windows = shell.windows;
    assertEquals(windows[0]?.page, source.html);
    assertEquals(windows[1]?.page, source.html);
    assertEquals(windows[2]?.page, windows[2]?.specification.html);
    const announced = await nextEvent(bridge, cursor, "app.build");
    assertEquals(announced.data, { build: source.build });
  });
  await source.close();
});

Deno.test("page bridge: hostile builds never reach the page as a build", async () => {
  const hostile = ["", "x", "<script>alert(1)</script>", ...PROTOTYPE_WORDS];
  const schema = CORE_EVENTS.get("app.build")?.data;
  assert(schema !== undefined);
  await expectPrototypeUntouched(() => {
    for (const build of hostile) assertEquals(check(schema, { build }).ok, false, build);
    return Promise.resolve();
  });
});

Deno.test("window: the second script is handed over by a bound function, from the page source", async () => {
  const { source, use } = await changeableSource();
  const shell = new HeadlessShell();
  const core = {
    receive: () => Promise.resolve(null),
    next: () => Promise.resolve(null),
    announceBuild: () => {},
  };
  windowOpener(shell, core, source)();
  const binding = shell.windows[0]?.specification.bindings?.[PAGE_SECOND_SCRIPT_BINDING];
  assert(binding !== undefined, "the window binds the second script's function");
  assertEquals(await binding(), "console.log('second')");
  // A rebuilt page hands over its own second script, and the page that asked checks its hash.
  use({ script: "console.log(2)", second: "console.log('next second')", styles: "" });
  assertEquals(await source.refresh(), true);
  assertEquals(await binding(), "console.log('next second')");
  // It needs no core: the function answers the same with a core that answers nothing.
  assertEquals(typeof (await binding()), "string");
  await source.close();
});

Deno.test("window: the second script's function takes no argument from the page", async () => {
  const { source } = await changeableSource();
  const shell = new HeadlessShell();
  const core = {
    receive: () => Promise.resolve(null),
    next: () => Promise.resolve(null),
    announceBuild: () => {},
  };
  windowOpener(shell, core, source)();
  const binding = shell.windows[0]?.specification.bindings?.[PAGE_SECOND_SCRIPT_BINDING];
  assert(binding !== undefined);
  await expectPrototypeUntouched(async () => {
    for (const hostile of [...PROTOTYPE_WORDS, "../page.js", { path: "/etc/passwd" }, null]) {
      assertEquals(
        await binding(hostile),
        "console.log('second')",
        "no argument chooses what is served",
      );
    }
  });
  await source.close();
});

Deno.test("window: a CJK font is handed over by a bound function, from the manifest the page names (ADR-0261)", async () => {
  const { source, use } = await changeableSource();
  const shell = new HeadlessShell();
  const core = {
    receive: () => Promise.resolve(null),
    next: () => Promise.resolve(null),
    announceBuild: () => {},
  };
  windowOpener(shell, core, source)();
  const binding = shell.windows[0]?.specification.bindings?.[PAGE_FONTS_BINDING];
  assert(binding !== undefined, "the window binds the fonts' function");
  // A build with no fonts hands nothing over, and says so.
  await assertRejects(async () => await binding("manifest"), Error, "carries no CJK fonts");
  const manifest = await readFontManifestText();
  assert(manifest !== undefined);
  use({ ...bundle("console.log(3)"), fonts: manifest });
  assertEquals(await source.refresh(), true);
  assertEquals(await binding("manifest"), manifest);
  assert(typeof (await binding("sc-004")) === "string");
  await expectPrototypeUntouched(async () => {
    for (const hostile of [...PROTOTYPE_WORDS, "../page.js", { path: "/etc/passwd" }, null, 7]) {
      await assertRejects(async () => await binding(hostile), Error, "not a font");
    }
  });
  await source.close();
});

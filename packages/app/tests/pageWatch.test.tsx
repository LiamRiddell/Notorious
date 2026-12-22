/**
 * @module
 * The page's watchdog (#1275, ADR-0324): each failure goes to the host as an error's wire form
 * with one of the three page codes, too many too fast is the page failing, the host's answer is
 * acted on (stopped shows the crash screen, recovered the banner), a page with no host stops
 * rather than loops, failures caught before the second script arrived are handed over, and the
 * view a reload opens with is kept and read back through its schema. The regions' boundaries
 * report and draw their card. Fault injection breaks the page and a region over and over; hostile
 * values (prototype names, look-alike and script-shaped text, oversized stacks, broken storage)
 * end in an honest refusal, never a crash.
 */
import { assert, assertEquals, assertStringIncludes, assertThrows } from "@std/assert";
import { renderToStaticMarkup } from "react-dom/server";
import { isValidElement, type ReactNode } from "react";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, TEXT_EDGES } from "#test-kit";
import { MAX_KEPT_SELECTION, PAGE_KEPT_FOR_MS } from "@notorious/protocol/pageWatch";
import { translate } from "../src/language.ts";
import type { CrashWords } from "../src/crashFacts.ts";
import {
  pageWire,
  RECOVERED,
  REGION_REPEATS,
  startPageWatch,
  UNHANDLED_BURST,
  type WatchOptions,
} from "../src/pageWatchPart.ts";
import {
  type ChromeStore,
  keepView,
  type KeptStore,
  openPanel,
  sessionKeptStore,
  takeView,
  viewOf,
} from "../src/pageKeepPart.ts";
import { readKept } from "../src/pageKeep.ts";
import { keptSelection, takeWatch, watchReport } from "../src/pageWatch.ts";
import { RegionBoundary } from "../src/regionBoundary.tsx";
import { RecoveredBanner, RecoveredNotice, RegionCard } from "../src/recoveryParts.tsx";
import { useAppStore } from "../src/store/appStore.ts";
import { useBoardStore } from "../src/store/boardStore.ts";

const WORDS: CrashWords = { say: translate, dateTime: (time) => new Date(time).toISOString() };

/**
 * A scope with no events and a shown document.
 */
function scope(visibility = "visible") {
  const listeners = new Map<string, (event: Event) => void>();
  return {
    listeners,
    addEventListener: (type: string, listener: (event: Event) => void) =>
      void listeners.set(type, listener),
    removeEventListener: (type: string) => void listeners.delete(type),
    document: { visibilityState: visibility },
  };
}

/**
 * A kept store in memory, or one that throws on every call.
 */
function memoryStore(broken = false): KeptStore & { value: string | null } {
  const store: KeptStore & { value: string | null } = {
    value: null,
    read: () => {
      if (broken) throw new DOMException("storage refused", "SecurityError");
      return store.value;
    },
    write: (value) => {
      if (broken) throw new DOMException("quota exceeded", "QuotaExceededError");
      store.value = value;
    },
  };
  return store;
}

/**
 * A watch on a clock the test moves, sending to `answer`, with what it sent and what it told.
 */
function watch(answer?: (message: Record<string, unknown>) => unknown, keep = memoryStore()) {
  let time = 5_000_000;
  const sent: Record<string, unknown>[] = [];
  const failures: string[] = [];
  const options: WatchOptions = {
    send: answer === undefined ? undefined : (message) => {
      const value = typeof message === "object" && message !== null ? { ...message } : {};
      sent.push(value);
      return Promise.resolve(answer(value));
    },
    scope: scope(),
    app: {
      getState: () => ({ board: { documentId: "board-a" }, fail: (why) => failures.push(why) }),
    },
    chrome: useBoardStore,
    keep,
    readKept,
    now: () => time,
  };
  const started = startPageWatch(options);
  return { started, sent, failures, keep, pass: (ms: number) => (time += ms) };
}

/**
 * Lets the promises a watch started settle.
 */
async function settle(): Promise<void> {
  for (let round = 0; round < 5; round++) await Promise.resolve();
}

Deno.test("page wire: what was thrown, as an error's wire form the host reads", () => {
  const wire = pageWire("region.failed", new TypeError("a broken panel"), "layers");
  assertEquals(Reflect.get(wire, "kind"), "notorious.error");
  assertEquals(Reflect.get(wire, "name"), "TypeError");
  assertEquals(Reflect.get(wire, "code"), "region.failed");
  assertEquals(Reflect.get(wire, "part"), "region");
  assertEquals(Reflect.get(wire, "message"), "a broken panel");
  assertEquals(Reflect.get(wire, "context"), { region: "layers" });
  assertEquals(Reflect.get(pageWire("page.failed", "plain text"), "part"), "page");
  assertEquals(Reflect.get(pageWire("page.failed", ""), "message"), "Error was thrown");
});

Deno.test("page wire: hostile throws are cut to the wire form's limits and named safely", async () => {
  await expectPrototypeUntouched(() => {
    const huge = new Error("m".repeat(50_000));
    huge.stack = `${"s".repeat(50_000)}\ud83d`;
    const wire = pageWire("page.unhandled", huge);
    assertEquals(String(Reflect.get(wire, "message")).length, 2_000);
    assertEquals(String(Reflect.get(wire, "stack")).length, 8_000);
    assert(String(Reflect.get(wire, "stack")).isWellFormed(), "no half of a character");
    const named = new Error("x");
    named.name = "<img onerror=alert(1)>";
    assertEquals(Reflect.get(pageWire("page.unhandled", named), "name"), "Error");
    const getter = {
      get message(): string {
        throw new Error("no");
      },
    };
    const poisoned = {
      toString: () => {
        throw new Error("no");
      },
    };
    // A throw whose own toString throws is described by the kinds of value alone.
    assertEquals(
      Reflect.get(pageWire("page.unhandled", poisoned), "message"),
      "a thrown object, unreadable (object)",
    );
    assert(Reflect.get(pageWire("page.unhandled", getter), "message") !== undefined);
    for (const word of PROTOTYPE_WORDS) {
      // A region named after a prototype member, or not an id at all, is left out of the log.
      const id = Reflect.get(pageWire("region.failed", "x", word), "context");
      assert(id === undefined || Reflect.get(id, "region") === word.toLowerCase());
    }
    for (const text of TEXT_EDGES) pageWire("region.failed", text, text);
  });
});

Deno.test("page watch: each report goes to the host, and its answer is what was done", async () => {
  const { started, sent, failures } = watch((message) =>
    message["kind"] === "report" ? { did: "retry" } : { recovered: false, stopped: false }
  );
  assertEquals(await started.report("region.failed", new Error("x"), "layers"), "retry");
  const report = sent.find((message) => message["kind"] === "report");
  assertEquals(Reflect.get(Reflect.get(report ?? {}, "error") ?? {}, "code"), "region.failed");
  assertEquals(failures, []);
  started.stop();
});

Deno.test("page watch: an answer that is not one leaves the page as if no host answered", async () => {
  for (const answer of [null, "stopped", { did: "__proto__" }, { did: "restart-app" }, 7]) {
    const { started, failures } = watch(() => answer);
    assertEquals(await started.report("region.failed", "x", "frames"), "retry");
    assertEquals(await started.report("page.unhandled", "x"), "none");
    assertEquals(failures, []);
    started.stop();
  }
  // A host that throws is a host that did not answer: a failed page stops on the crash screen.
  const { started, failures } = watch(() => {
    throw new Error("the binding broke");
  });
  assertEquals(await started.report("page.failed", new Error("render loop")), "stopped");
  assertEquals(failures, ["render loop"]);
  started.stop();
});

Deno.test("page watch: without a host, a failing page stops at once rather than looping", async () => {
  const { started, failures } = watch();
  assertEquals(await started.report("page.failed", new Error("the store broke")), "stopped");
  assertEquals(await started.report("page.failed", new Error("again")), "stopped");
  assertEquals(failures, ["the store broke"], "the crash screen is shown once");
  started.stop();
});

Deno.test("page watch: fault injection, too many failures too fast are the page failing", async () => {
  const codes: unknown[] = [];
  const { started, pass } = watch((message) => {
    if (message["kind"] === "report") {
      codes.push(Reflect.get(Reflect.get(message, "error") ?? {}, "code"));
    }
    return { did: "none" };
  });
  for (let index = 1; index < UNHANDLED_BURST; index++) await started.report("page.unhandled", "x");
  assertEquals(codes.filter((code) => code === "page.failed").length, 0);
  await started.report("page.unhandled", "x");
  assertEquals(codes.at(-1), "page.failed", "the fifth in ten seconds");
  // Spread out, the same number of errors is a page that runs on.
  codes.length = 0;
  pass(60_000);
  for (let index = 0; index < 20; index++) {
    await started.report("page.unhandled", "x");
    pass(3_000);
  }
  assertEquals(codes.filter((code) => code === "page.failed").length, 0);
  // One region broken over and over is the page failing; other regions are counted apart.
  codes.length = 0;
  for (let index = 1; index < REGION_REPEATS; index++) {
    await started.report("region.failed", "x", "layers");
    await started.report("region.failed", "x", "frames");
  }
  assertEquals(codes.filter((code) => code === "page.failed").length, 0);
  await started.report("region.failed", "x", "layers");
  assertEquals(codes.at(-1), "page.failed");
  started.stop();
});

Deno.test("page watch: beats say whether the page is shown, and act on the host's answer", async () => {
  RECOVERED.set(false);
  const { started, sent, failures } = watch((message) =>
    message["kind"] === "beat" ? { recovered: true, stopped: true } : null
  );
  await settle();
  assertEquals(sent[0], { kind: "beat", visible: true }, "it beats as it starts");
  assert(RECOVERED.get(), "a recovered page shows the banner");
  assertEquals(failures, [""], "a page the host stopped shows the crash screen");
  started.beat(false);
  await settle();
  assertEquals(sent.at(-1), { kind: "beat", visible: false });
  assertEquals(failures.length, 1, "the crash screen is shown once");
  started.stop();
  RECOVERED.set(false);
});

Deno.test("page watch: what the first script held is handed over, oldest first", async () => {
  const codes: unknown[] = [];
  const held: [("region.failed" | "page.unhandled" | "page.failed"), unknown, string][] = [
    ["page.unhandled", "early", ""],
    ["region.failed", "early", "comments"],
  ];
  const started = startPageWatch({
    send: (message) => {
      const error = typeof message === "object" && message !== null
        ? Reflect.get(message, "error")
        : undefined;
      if (error !== undefined) codes.push(Reflect.get(error, "code"));
      return Promise.resolve(null);
    },
    scope: scope(),
    app: { getState: () => ({ board: null, fail: () => {} }) },
    chrome: useBoardStore,
    keep: null,
    readKept,
    held,
  });
  await settle();
  assertEquals(codes, ["page.unhandled", "region.failed"]);
  assertEquals(held.length, 0, "taken");
  started.stop();
});

Deno.test("page watch: the page leaving says so, and a stopped watch stops listening", async () => {
  const listening = scope();
  const sent: unknown[] = [];
  const started = startPageWatch({
    send: (message) => (sent.push(message), Promise.resolve(null)),
    scope: listening,
    app: { getState: () => ({ board: null, fail: () => {} }) },
    chrome: useBoardStore,
    keep: null,
    readKept,
  });
  listening.listeners.get("pagehide")?.(new Event("pagehide"));
  await settle();
  assert(sent.some((message) => JSON.stringify(message) === '{"kind":"leaving"}'));
  started.stop();
  assertEquals(listening.listeners.has("pagehide"), false);
});

Deno.test("kept view: the board, its selection and its panel come back once, read by schema", async () => {
  useBoardStore.getState().setSelection(["a", "b"]);
  useBoardStore.getState().setFramesOpen(true);
  const view = viewOf({ getState: () => ({ board: { documentId: "board-a" } }) }, useBoardStore);
  assertEquals(view, { board: "board-a", selection: ["a", "b"], panel: "frames" });
  const store = memoryStore();
  keepView(store, view, 1_000);
  useBoardStore.getState().setFramesOpen(false);
  const { started } = watch(undefined, store);
  // The watch beat as it started and kept the view again: the board's current one.
  keepView(store, view, 5_000_000);
  assertEquals(started.restore("board-b"), null, "another board takes nothing");
  keepView(store, view, 5_000_000);
  assertEquals(started.restore("board-a"), ["a", "b"]);
  assert(useBoardStore.getState().framesOpen, "the panel opened");
  assertEquals(started.restore("board-a"), null, "taken once");
  started.stop();
  useBoardStore.getState().setFramesOpen(false);
  useBoardStore.getState().setSelection([]);
  await settle();
});

Deno.test("kept view: stale, damaged, hostile or oversized views are refused", async () => {
  const fresh = { board: "b", selection: ["x"], panel: "layers" as const, at: 1_000 };
  assertEquals(readKept(fresh, "b", 1_000 + PAGE_KEPT_FOR_MS), fresh);
  assertEquals(readKept(fresh, "b", 1_001 + PAGE_KEPT_FOR_MS), null, "too old");
  assertEquals(readKept(fresh, "b", 999), null, "from the future");
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(readKept({ ...fresh, panel: word }, "b", 1_000), null, word);
      assertEquals(readKept(JSON.parse(`{"${word}":1}`), "b", 1_000), null, word);
    }
    const many = Array.from({ length: MAX_KEPT_SELECTION + 1 }, (_, index) => `id-${index}`);
    assertEquals(readKept({ ...fresh, selection: many }, "b", 1_000), null);
    assertEquals(readKept({ ...fresh, extra: true }, "b", 1_000), null);
    for (const value of [null, "text", 7, [], { board: "b" }]) {
      assertEquals(readKept(value, "b", 1_000), null);
    }
  });
  // Damaged JSON and storage that refuses hold no view, and never throw.
  const damaged = memoryStore();
  damaged.value = "{not json";
  assertEquals(takeView(damaged), null);
  assertEquals(takeView(memoryStore(true)), null);
  keepView(memoryStore(true), { board: "b", selection: [], panel: "none" }, 1);
  assertEquals(sessionKeptStore(null), null);
  assertEquals(
    sessionKeptStore({
      get sessionStorage(): never {
        throw new DOMException("blocked", "SecurityError");
      },
    }),
    null,
  );
  // A storage whose methods are not functions keeps and reads nothing.
  const odd = sessionKeptStore({ sessionStorage: { getItem: 1, setItem: "no" } });
  assertEquals(odd?.read(), null);
  odd?.write("x");
});

Deno.test("kept view: a panel that is none opens nothing, each other opens its own", () => {
  const opened: string[] = [];
  const chrome: ChromeStore = {
    getState: () => ({
      selection: [],
      layersOpen: false,
      commentsPanelOpen: false,
      framesOpen: false,
      sidePanel: null,
      setLayersOpen: () => void opened.push("layers"),
      setCommentsPanelOpen: () => void opened.push("comments"),
      setFramesOpen: () => void opened.push("frames"),
      setSidePanel: (panel) => void opened.push(String(panel)),
    }),
  };
  for (const panel of ["none", "layers", "comments", "frames", "activity", "history"] as const) {
    openPanel(chrome, panel);
  }
  assertEquals(opened, ["layers", "comments", "frames", "activity", "history"]);
});

Deno.test("hold: failures before the watchdog are held and handed over; none to be had stops", () => {
  useAppStore.setState({ failure: null });
  // Until the second script answers, a failure is held and nothing is shown.
  watchReport("region.failed", new Error("held"), "layers");
  assertEquals(keptSelection("board-a"), null, "no watchdog yet");
  // The second script holds no watchdog: a held page.failed, or a later one, stops the page.
  takeWatch(undefined);
  assertEquals(useAppStore.getState().failure, null, "a region alone does not stop the page");
  watchReport("page.failed", new Error("render loop"));
  assertEquals(useAppStore.getState().failure, "");
});

Deno.test("region boundary: a throw reports the region, Try again draws it afresh", () => {
  const reports: unknown[][] = [];
  const boundary = new RegionBoundary({
    region: "layers",
    report: (code, thrown, region) => void reports.push([code, thrown, region]),
    children: "the panel",
  });
  const first = boundary.render();
  assert(isValidElement(first));
  boundary.state = { ...boundary.state, ...RegionBoundary.getDerivedStateFromError() };
  boundary.componentDidCatch(new Error("broken"));
  assertEquals(reports.length, 1);
  assertEquals(reports[0]?.[0], "region.failed");
  assertEquals(reports[0]?.[2], "layers");
  const card = boundary.render();
  assert(isValidElement<{ draw: unknown }>(card));
  assertEquals(typeof card.props.draw, "function");
  // The whole app's boundary reports the page that can no longer run.
  const page = new RegionBoundary({
    region: "page",
    report: (code) => void reports.push([code]),
    children: null,
  });
  page.componentDidCatch("anything");
  assertEquals(reports.at(-1), ["page.failed"]);
  // Thrown values of every kind are reported, never thrown again.
  for (const value of [undefined, null, 0, Symbol("x"), { toString: () => "x" }]) {
    boundary.componentDidCatch(value);
  }
  assertEquals(reports.length, 7);
});

Deno.test("recovery parts: the region card and the banner say the calm words, in the kit", () => {
  const card = renderToStaticMarkup(<RegionCard words={WORDS} onRetry={() => {}} />);
  assertStringIncludes(card, "Something went wrong here");
  assertStringIncludes(card, "Notorious recovered. Your work is saved.");
  assertStringIncludes(card, "Try again");
  assertStringIncludes(card, 'role="alert"');
  const floating = renderToStaticMarkup(<RegionCard words={WORDS} floating onRetry={() => {}} />);
  assertStringIncludes(floating, "fixed");
  const banner = renderToStaticMarkup(<RecoveredBanner words={WORDS} onDone={() => {}} still />);
  assertStringIncludes(banner, "Notorious recovered. Your work is safe.");
  // The notice draws the banner only while the watchdog says the page was recovered.
  RECOVERED.set(false);
  assertEquals(renderToStaticMarkup(<RecoveredNotice words={WORDS} />), "");
  RECOVERED.set(true);
  assertStringIncludes(renderToStaticMarkup(<RecoveredNotice words={WORDS} />), "recovered");
  RECOVERED.set(false);
  // Never a stack on screen.
  const node: ReactNode = <RegionCard words={WORDS} onRetry={() => {}} />;
  assert(!renderToStaticMarkup(node).includes("at "));
});

Deno.test("hostile: a kept view store that fails for anything but a refusal is thrown on", () => {
  const faulty: KeptStore = {
    read: () => {
      throw new TypeError("a fault of the page");
    },
    write: () => {
      throw new TypeError("a fault of the page");
    },
  };
  assertThrows(() => takeView(faulty), TypeError, "a fault of the page");
  assertThrows(
    () => keepView(faulty, { board: "b", selection: [], panel: "none" }, 1),
    TypeError,
    "a fault of the page",
  );
  assertThrows(
    () =>
      sessionKeptStore({
        get sessionStorage(): never {
          throw new TypeError("a fault of the page");
        },
      }),
    TypeError,
  );
});

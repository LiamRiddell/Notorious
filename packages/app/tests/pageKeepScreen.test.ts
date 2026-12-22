/**
 * @module
 * The screen a reload keeps while no board is shown (ADR-0324): Settings at its section and Home
 * scrolled come back through the app's own navigation state, once, and only when nothing else was
 * opened first. Damaged, stale, oversized and prototype-named values are refused, never trusted.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import {
  KEPT_SETTINGS_SECTIONS,
  PAGE_KEPT_FOR_MS,
  PAGE_KEPT_SCREEN_KEY,
} from "@notorious/protocol/pageWatch";
import { readHomeScroll, setHomeRoot } from "../src/homeScroll.ts";
import { readKeptScreen } from "../src/pageKeepScreen.ts";
import {
  keepView,
  type KeptStore,
  type NavigationStore,
  openScreen,
  peekView,
  screenOf,
  sessionKeptStore,
} from "../src/pageKeepPart.ts";
import { startPageWatch, type WatchOptions } from "../src/pageWatchPart.ts";
import { readKept } from "../src/pageKeep.ts";
import { SETTINGS_SECTIONS } from "../src/settingsScreen.tsx";
import { useAppStore } from "../src/store/appStore.ts";
import { useBoardStore } from "../src/store/boardStore.ts";

/**
 * A kept store in memory.
 */
function memoryStore(): KeptStore & { value: string | null } {
  const store: KeptStore & { value: string | null } = {
    value: null,
    read: () => store.value,
    write: (value) => void (store.value = value),
  };
  return store;
}

/**
 * A navigation store whose state a test sets, recording what the watch opened.
 */
function navigation(shown: { board?: unknown; vault?: boolean; settings?: string | null } = {}) {
  const opened: unknown[] = [];
  const state = {
    board: shown.board ?? null,
    app: shown.vault === false ? null : { vault: {} },
    settings: shown.settings ?? null,
    openSettings: (section: string | null) => void opened.push(["settings", section]),
    restoreHome: (offset: number) => void opened.push(["home", offset]),
  };
  const store: NavigationStore & { state: typeof state } = { state, getState: () => state };
  return { store, opened };
}

Deno.test("kept screen: the app's Settings sections are the sections a kept screen can open", () => {
  assertEquals([...KEPT_SETTINGS_SECTIONS], SETTINGS_SECTIONS.map((section) => section.id));
});

Deno.test("kept screen: a fresh one is read, a stale or future one is not", () => {
  const fresh = { settings: "appearance", homeScroll: 120, at: 1_000 };
  const expected = { settings: "appearance" as const, homeScroll: 120 };
  assertEquals(readKeptScreen(fresh, 1_000 + PAGE_KEPT_FOR_MS), expected);
  assertEquals(readKeptScreen(fresh, 1_001 + PAGE_KEPT_FOR_MS), null, "too old");
  assertEquals(readKeptScreen(fresh, 999), null, "from the future");
  assertEquals(readKeptScreen({ ...fresh, settings: null }, 2_000)?.settings, null, "Home");
});

Deno.test("kept screen: damaged, hostile and oversized values are refused", async () => {
  const fresh = { settings: null, homeScroll: 5, at: 1_000 };
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      assertEquals(readKeptScreen({ ...fresh, settings: word }, 1_000), null, word);
      assertEquals(readKeptScreen(JSON.parse(`{"${word}":1}`), 1_000), null, word);
    }
    for (const homeScroll of [-1, 10_000_001, Number.NaN, Infinity, "5", null]) {
      assertEquals(readKeptScreen({ ...fresh, homeScroll }, 1_000), null, String(homeScroll));
    }
    assertEquals(readKeptScreen({ ...fresh, settings: "<script>" }, 1_000), null);
    assertEquals(readKeptScreen({ ...fresh, extra: true }, 1_000), null);
    for (const value of [null, undefined, "text", 7, [], {}, { settings: null }]) {
      assertEquals(readKeptScreen(value, 1_000), null);
    }
  });
});

Deno.test("kept screen: it is kept only on Home or Settings with a vault open", () => {
  assertEquals(screenOf(navigation({ board: {} }).store, () => 0), null, "a board is shown");
  assertEquals(screenOf(navigation({ vault: false }).store, () => 0), null, "no vault");
  const home = navigation();
  assertEquals(screenOf(home.store, () => 311.6), { settings: null, homeScroll: 312 });
  assertEquals(screenOf(home.store, () => -40)?.homeScroll, 0, "never negative");
  const settings = navigation({ settings: "keyboard" });
  assertEquals(screenOf(settings.store, () => 0)?.settings, "keyboard");
  assertEquals(
    screenOf(navigation({ settings: "__proto__" }).store, () => 0),
    null,
    "unknown section",
  );
});

Deno.test("kept screen: Settings and Home open once, and never over what the person opened", () => {
  const settings = navigation();
  openScreen(settings.store, { settings: "agents", homeScroll: 0 });
  assertEquals(settings.opened, [["settings", "agents"]]);
  const home = navigation();
  openScreen(home.store, { settings: null, homeScroll: 640 });
  assertEquals(home.opened, [["home", 640]]);
  const top = navigation();
  openScreen(top.store, { settings: null, homeScroll: 0 });
  assertEquals(top.opened, [], "Home at its top needs nothing");
  const onBoard = navigation({ board: {} });
  openScreen(onBoard.store, { settings: "agents", homeScroll: 9 });
  assertEquals(onBoard.opened, [], "a board is already shown");
  const inSettings = navigation({ settings: "about" });
  openScreen(inSettings.store, { settings: "agents", homeScroll: 9 });
  assertEquals(inSettings.opened, [], "a section is already shown");
});

Deno.test("kept screen: peeking leaves it in place, and damaged storage holds none", () => {
  const store = memoryStore();
  keepView(store, { settings: "vault", homeScroll: 0 }, 1_000);
  assertEquals(readKeptScreen(peekView(store), 1_000), { settings: "vault", homeScroll: 0 });
  assert(store.value !== null, "left in place");
  store.value = "{broken";
  assertEquals(peekView(store), null);
  assertEquals(peekView(null), null);
  assertEquals(sessionKeptStore(null, PAGE_KEPT_SCREEN_KEY), null);
});

Deno.test("kept screen: the first beat does not erase it before it is opened", () => {
  // A kept Settings screen sits in storage; the watch starts with no vault yet, as a reload does.
  const store = memoryStore();
  keepView(store, { settings: "privacy", homeScroll: 0 }, 5_000_000);
  const { store: nav, opened } = navigation({ vault: false });
  let time = 5_000_000;
  const options: WatchOptions = {
    send: undefined,
    scope: {
      addEventListener: () => {},
      removeEventListener: () => {},
      document: { visibilityState: "visible" },
    },
    app: { getState: () => ({ board: null, fail: () => {} }) },
    chrome: useBoardStore,
    keep: null,
    readKept,
    screen: { navigation: nav, homeScroll: () => 0, keep: store, readKept: readKeptScreen },
    now: () => time,
  };
  const watch = startPageWatch(options);
  assertEquals(readKeptScreen(peekView(store), time), { settings: "privacy", homeScroll: 0 });
  watch.restoreScreen();
  assertEquals(opened, [["settings", "privacy"]]);
  watch.restoreScreen();
  assertEquals(opened.length, 1, "opened once");
  time += 1_000;
  nav.state.app = { vault: {} };
  nav.state.settings = "privacy";
  watch.beat(true);
  assertEquals(readKeptScreen(peekView(store), time), { settings: "privacy", homeScroll: 0 });
  watch.stop();
});

Deno.test("kept screen: through the real app store, Settings and Home scroll come back", () => {
  const before = useAppStore.getState();
  try {
    useAppStore.getState().openSettings(null);
    useAppStore.getState().restoreHome(480);
    assertEquals(useAppStore.getState().takeHomeRestore(), 480);
    assertEquals(useAppStore.getState().takeHomeRestore(), null, "taken once");
    openScreen(useAppStore, { settings: "appearance", homeScroll: 0 });
    assertEquals(useAppStore.getState().settings, "appearance");
  } finally {
    useAppStore.setState({
      settings: before.settings,
      homeRestore: before.homeRestore,
    });
  }
});

Deno.test("home scroll: reading the offset updates no store, scrolling updates nothing, hostile bodies read as 0", () => {
  let updates = 0;
  const unsubscribe = useAppStore.subscribe(() => void updates++);
  try {
    const body = { scrollTop: 250.4 };
    setHomeRoot({ querySelector: () => body });
    // Scrolling is the page body's own property changing; nothing of the app listens to it.
    for (let step = 0; step < 500; step++) body.scrollTop += 3;
    assertEquals(updates, 0, "no app store update while Home scrolls");
    assertEquals(readHomeScroll(), 1750);
    assertEquals(updates, 0, "no app store update when the offset is read");
    for (const hostile of [null, undefined, "5", Number.NaN, Infinity, -9, {}]) {
      setHomeRoot({ querySelector: () => ({ scrollTop: hostile }) });
      assertEquals(readHomeScroll(), 0, String(hostile));
    }
    setHomeRoot({ querySelector: () => null });
    assertEquals(readHomeScroll(), 0, "no page body");
    setHomeRoot(null);
    assertEquals(readHomeScroll(), 0, "Home not shown");
  } finally {
    unsubscribe();
    setHomeRoot(null);
  }
});

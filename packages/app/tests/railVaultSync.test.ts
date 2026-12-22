/**
 * @module
 * The rail follows the open vault's pins (ADR-0465): the vault's list is put in the rail when it
 * differs and left alone when it does not or when the vault keeps none; tools this device does
 * not have are dropped, Select stays first and hostile lists are resolved, never a crash; and a
 * change the app's state brings later is applied, once, without a loop.
 */
import { assert, assertEquals } from "@std/assert";
import { PROTOTYPE_WORDS } from "#test-kit";
import { APP_SNAPSHOT } from "@notorious/protocol";
import { check } from "@notorious/validation";
import { vaultRailChange, watchVaultRail } from "../src/railVaultSync.ts";
import { useAppStore } from "../src/store/appStore.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import { RAIL_SLOTS } from "../src/toolSlots.ts";

const SLOT_IDS = RAIL_SLOTS.map((slot) => slot.id);
const [SELECT = "", A = "", B = "", C = ""] = SLOT_IDS;

/**
 * The app's state as the core answers it with a vault open pinning `railLayout`.
 */
function answerWith(railLayout: readonly string[] | null): Record<string, unknown> {
  // Every field the core sends, at its value with nothing waiting.
  return {
    vault: {
      id: "01JB8Q00000000000000000VKT",
      name: "Studio",
      path: "C:\\Vaults\\Studio",
      railLayout,
    },
    entries: [],
    recent: [],
    defaultLocation: "C:\\Users\\Ana\\Documents",
    person: "Ana",
    summaries: {},
    removed: [],
    agentEndpoint: null,
    folderDialog: true,
    approvals: [],
    preferences: {
      launch: "last",
      theme: "system",
      close: "tray",
      singleKeys: "on",
      exchangeRates: "off",
      minimap: "shown",
      navigation: "auto",
      wheel: "pans",
      cursors: "shown",
      bringing: "follow",
      toolbar: "always",
      alignment: "on",
      grid: "dots",
      spelling: "on",
      proximity: "off",
      smartDrawing: "off",
      contrast: "off",
      precise: "off",
      linkPreviews: "off",
      updates: "on",
      language: "auto",
      motion: "system",
    },
    version: "0.8.0",
    opening: null,
    health: { saveProblem: null, diskFull: false, skipped: [], reach: "ok" },
    crash: null,
    working: [],
    whatsNew: null,
    update: { state: "none" },
    lostVault: null,
    closeAsked: false,
  };
}

/**
 * Puts the app's state with a vault pinning `railLayout` in the store.
 */
function start(railLayout: readonly string[] | null): void {
  const read = check(APP_SNAPSHOT, answerWith(railLayout));
  assert(read.ok, read.ok ? "" : `${read.problem.path} ${read.problem.message}`);
  useAppStore.getState().setApp(read.value);
}

Deno.test("vaultRailChange: a vault with none changes nothing", () => {
  assertEquals(vaultRailChange(null, [SELECT], SLOT_IDS), null);
  assertEquals(vaultRailChange(undefined, [SELECT], SLOT_IDS), null);
});

Deno.test("vaultRailChange: the same list changes nothing, a different one is answered", () => {
  assertEquals(vaultRailChange([SELECT, B], [SELECT, B], SLOT_IDS), null);
  assertEquals(vaultRailChange([SELECT, C], [SELECT, B], SLOT_IDS), [SELECT, C]);
  assertEquals(vaultRailChange([SELECT, C], null, SLOT_IDS), [SELECT, C]);
});

Deno.test("vaultRailChange: Select comes first, unknown and repeated ids are dropped", () => {
  assertEquals(vaultRailChange([B, "ghost", B, C], null, SLOT_IDS), [SELECT, B, C]);
});

Deno.test("vaultRailChange: prototype words and an oversized list are resolved, never a crash", () => {
  for (const word of PROTOTYPE_WORDS) {
    assertEquals(vaultRailChange([word, C], null, SLOT_IDS), [SELECT, C], word);
  }
  const huge = Array.from({ length: 5_000 }, (_, at) => `tool${at}`);
  assertEquals(vaultRailChange(huge, null, SLOT_IDS), [SELECT]);
});

Deno.test("watchVaultRail: applies the vault's list now and when the app's state changes it", () => {
  useBoardStore.setState({ railPinned: null });
  start([SELECT, C, B]);
  const stop = watchVaultRail(RAIL_SLOTS);
  try {
    assertEquals(useBoardStore.getState().railPinned, [SELECT, C, B]);
    start([SELECT, A]);
    assertEquals(useBoardStore.getState().railPinned, [SELECT, A]);
    // A vault that keeps none leaves the rail as it is.
    start(null);
    assertEquals(useBoardStore.getState().railPinned, [SELECT, A]);
  } finally {
    stop();
    useAppStore.getState().setApp(null);
    useBoardStore.setState({ railPinned: null });
  }
});

Deno.test("watchVaultRail: once stopped, the app's state no longer moves the rail", () => {
  useBoardStore.setState({ railPinned: null });
  const stop = watchVaultRail(RAIL_SLOTS);
  stop();
  start([SELECT, C]);
  assertEquals(useBoardStore.getState().railPinned, null);
  useAppStore.getState().setApp(null);
});

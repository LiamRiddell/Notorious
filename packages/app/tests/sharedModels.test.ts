/**
 * @module
 * The page's types are the Core API's shared models: what the core sends, read through its
 * schema, is the page's type as it stands, and a screen still accepts the fields `Lenient`
 * leaves out. Nothing a schema refuses can be typed as one of them.
 */
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS, VALUE_EDGES } from "#test-kit";
import {
  APP_SNAPSHOT,
  BOARD_SUMMARY,
  PREFERENCES,
  VAULT_SNAPSHOT,
  WRITE_RESULT,
} from "@notorious/protocol";
import { check, is } from "@notorious/validation";
import type {
  AppSnapshot,
  BoardSummary,
  Lenient,
  Preferences,
  VaultState,
  WhatsNew,
  WriteResult,
} from "../src/types.ts";

const VAULT = "01JB8Q00000000000000000VAT";
const BOARD = "01JB8Q00000000000000000BEN";
const TIME = "2026-10-07T01:00:00.000Z";
const ENTRY = {
  id: "1@123456",
  kind: "board",
  name: "Budget",
  parent: null,
  index: 0,
  documentId: BOARD,
};
const SUMMARY = {
  blocks: 3,
  notes: 1,
  editedAt: TIME,
  tiles: [{ x: 0, y: 0, w: 50, h: 100, tone: "amber" }],
};
const HEALTH = { saveProblem: null, diskFull: false, skipped: [], reach: "ok" };
const SETTINGS = {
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
};

/**
 * An app snapshot as the core sends one with a vault open.
 */
function sentSnapshot(): Record<string, unknown> {
  // Every field the core fills, with one board summarized and an agent working on it.
  return {
    vault: {
      id: VAULT,
      name: "My vault",
      path: "C:\\Users\\Sam\\Documents\\My vault",
      brandColors: [{ id: "ink", name: "Ink", hex: "#111111" }],
    },
    entries: [ENTRY],
    recent: [{
      id: VAULT,
      path: "C:\\Vaults\\My vault",
      name: "My vault",
      lastOpened: TIME,
      status: null,
    }],
    defaultLocation: "C:\\Users\\Sam\\Documents",
    person: "Sam",
    summaries: { [BOARD]: SUMMARY },
    removed: [],
    agentEndpoint: null,
    folderDialog: true,
    approvals: [],
    preferences: SETTINGS,
    version: "0.10.0",
    opening: null,
    health: HEALTH,
    crash: null,
    working: [BOARD],
    whatsNew: null,
    update: { state: "none" },
    lostVault: null,
    closeAsked: false,
  };
}

Deno.test("shared models: what the core sends, read through its schema, is the page's type", () => {
  const app = check(APP_SNAPSHOT, sentSnapshot());
  assert(app.ok);
  const page: AppSnapshot = app.value;
  assertEquals([page.person, page.summaries?.[BOARD]?.tiles?.[0]?.tone], ["Sam", "amber"]);
  assertEquals(page.vault?.brandColors?.[0]?.name, "Ink");
  // A brand color whose hex is not #rrggbb in lower case is refused (ADR-0182).
  const shouted = sentSnapshot();
  Reflect.set(Object(shouted["vault"]), "brandColors", [{ id: "ink", name: "Ink", hex: "#FFF" }]);
  assertEquals(is(APP_SNAPSHOT, shouted), false);
  const sentVault = {
    vault: VAULT,
    entries: [ENTRY],
    summaries: {},
    removed: [],
    working: [],
    health: HEALTH,
  };
  const vault = check(VAULT_SNAPSHOT, sentVault);
  assert(vault.ok);
  const state: VaultState = vault.value;
  assertEquals(state.health.reach, "ok");
  const written = check(WRITE_RESULT, { ok: false, code: "locked", message: "Held" });
  assert(written.ok);
  const result: WriteResult = written.value;
  assertEquals(result.ok ? null : result.code, "locked");
});

Deno.test("shared models: a screen accepts the fields Lenient leaves out", () => {
  // A launcher with no vault, as a story or a first start draws it.
  const launcher: AppSnapshot = {
    vault: null,
    entries: [],
    recent: [],
    defaultLocation: "C:\\",
    person: "Sam",
  };
  const settings: Preferences = { launch: "launcher", theme: "dark" };
  const card: BoardSummary = { blocks: 0, notes: 0, editedAt: null };
  const notes: WhatsNew = { version: "0.10.0", sections: [] };
  assertEquals([launcher.preferences, settings.close, card.tiles, notes.unseen], [
    undefined,
    undefined,
    undefined,
    undefined,
  ]);
  // Only the named fields loosen; the rest stay as the model has them.
  const loose: Lenient<{ readonly a: number; readonly b: string }, "b"> = { a: 1 };
  assertEquals(loose, { a: 1 });
});

Deno.test("shared models: hostile: what the schemas refuse never takes the page's types", async () => {
  await expectPrototypeUntouched(() => {
    for (const word of PROTOTYPE_WORDS) {
      const smuggled = { ...sentSnapshot(), ...JSON.parse(`{"${word}": {"person": "Mallory"}}`) };
      assertEquals(is(APP_SNAPSHOT, smuggled), false, word);
      assertEquals(
        is(PREFERENCES, { ...SETTINGS, ...JSON.parse(`{"${word}": "x"}`) }),
        false,
        word,
      );
    }
    for (const value of VALUE_EDGES) {
      assertEquals(is(APP_SNAPSHOT, value), false, typeof value);
      assertEquals(
        is(APP_SNAPSHOT, { ...sentSnapshot(), preferences: value }),
        false,
        typeof value,
      );
    }
    // A choice no build offers, a tile in a color the card has no paint for, or a summary
    // claiming a fraction of a block is not read as one.
    assertEquals(is(PREFERENCES, { ...SETTINGS, theme: "sepia" }), false);
    assertEquals(
      is(BOARD_SUMMARY, { ...SUMMARY, tiles: [{ x: 0, y: 0, w: 1, h: 1, tone: "red" }] }),
      false,
    );
    assertEquals(is(BOARD_SUMMARY, { ...SUMMARY, blocks: 1.5 }), false);
    assertEquals(is(APP_SNAPSHOT, { ...sentSnapshot(), person: "<script>".repeat(10_000) }), false);
  });
});

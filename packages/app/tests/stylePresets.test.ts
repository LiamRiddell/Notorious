/**
 * @module
 * The page's side of style presets (#223, ADR-0233): the selection's menu offers Save style as
 * preset and Apply preset only with the vault's presets, Apply preset dimmed with none and Save
 * dimmed at 50; Save keeps the first selected block's style and opens the name field; the name
 * offered is the first free "Style N", and a name the vault would refuse is refused with a reason;
 * Apply pastes a preset's style as one paste, leaving locked blocks out and saying so, and says a
 * preset is gone; the port saves through the bridge and answers the vault's refusal.
 */
import { messageText } from "../src/boardMessage.ts";
import { assert, assertEquals } from "@std/assert";
import { expectPrototypeUntouched, PROTOTYPE_WORDS } from "#test-kit";
import type { SceneBlock } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { APP_SNAPSHOT, MAX_STYLE_PRESETS, type StylePreset } from "@notorious/protocol";
import { check, type Schema } from "@notorious/validation";
import {
  APPLY_PRESET_ID,
  SAVE_PRESET_ROW,
  selectionMenu,
  type SelectionMenuOptions,
} from "../src/blocks/selectionMenu.ts";
import { lockedSkipped } from "../src/lockSelection.ts";
import type { CommandBridge } from "../src/myColors.ts";
import { NOT_A_PRESET_NAME, presetNameProblem, suggestedPresetName } from "../src/presetDialog.tsx";
import { useAppStore } from "../src/store/appStore.ts";
import { useBoardStore } from "../src/store/boardStore.ts";
import type { StyleClipboardHost } from "../src/styleClipboard.ts";
import { applyPreset, namePreset, PRESET_GONE, stylePresetsPort } from "../src/stylePresets.ts";

/**
 * A block of `kind` with its defaults filled in.
 */
function block(id: string, kind: string, fields: Partial<SceneBlock> = {}): SceneBlock {
  return {
    id,
    kind,
    x: 0,
    y: 0,
    w: 100,
    h: 100,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    ...fields,
  };
}

/**
 * A preset of a red border, saved from a note.
 */
const ALERT: StylePreset = Object.freeze({
  id: "alert",
  name: "Alert",
  kind: "note",
  style: Object.freeze({ border: "red", borderWidth: 4 }),
});

/**
 * A host over `blocks`, the first `selected` of them selected, recording each paste and what it
 * says.
 */
function host(blocks: readonly SceneBlock[], selected = blocks.length) {
  const pastes: [readonly string[], unknown][] = [];
  const said: string[] = [];
  const byId = new Map(blocks.map((each) => [each.id, each]));
  const made: StyleClipboardHost = {
    selection: blocks.slice(0, selected).map((each) => each.id),
    block: (id) => byId.get(id),
    lockedBy: () => undefined,
    paste: (ids, style) => void pastes.push([ids, style]),
    say: (message) => void said.push(messageText(message)),
    notify: (message) => void said.push(message),
  };
  return { made, pastes, said };
}

/**
 * A port over `presets` that saves nothing.
 */
function portOf(presets: readonly StylePreset[]) {
  return {
    presets: () => presets,
    save: () => Promise.resolve(null),
    subscribe: () => () => {},
  };
}

Deno.test("preset menu: the right-click menu holds Save style as preset and Apply preset (ADR-0417 addendum)", () => {
  const options: SelectionMenuOptions = {
    lockedBy: () => undefined,
    covers: true,
    presets: [ALERT, { id: "calm", name: "Calm" }],
  };
  const ids = selectionMenu([], [block("n1", "note")], options).sections.flat().map((row) =>
    row.id
  );
  // After Clear content, in the style group; Reset default style stays out.
  assertEquals(ids.includes(SAVE_PRESET_ROW.id), true);
  assertEquals(ids.includes(APPLY_PRESET_ID), true);
  assertEquals(ids.indexOf("copy-style") < ids.indexOf(SAVE_PRESET_ROW.id), true);
  assertEquals(ids.indexOf(APPLY_PRESET_ID) < ids.indexOf("arrange"), true);
  assertEquals(ids.includes("reset-default-style"), false);
  // Each preset is a row of the submenu that sets it by its id.
  const apply = selectionMenu([], [block("n1", "note")], options).sections.flat().find((row) =>
    row.id === APPLY_PRESET_ID
  );
  assertEquals(
    apply !== undefined && "items" in apply.does ? apply.does.items.map((row) => row.does) : [],
    [
      { command: "app.selection.apply_style_preset", input: { id: ALERT.id } },
      { command: "app.selection.apply_style_preset", input: { id: "calm" } },
    ],
  );
  // A row that cannot apply is left out (N2): no vault, no preset yet, the vault's cap.
  const idsOf = (given: SelectionMenuOptions) =>
    selectionMenu([], [block("n1", "note")], given).sections.flat().map((row) => row.id);
  assertEquals(idsOf({ ...options, presets: undefined }).includes(SAVE_PRESET_ROW.id), false);
  const none = idsOf({ ...options, presets: [] });
  assertEquals([none.includes(SAVE_PRESET_ROW.id), none.includes(APPLY_PRESET_ID)], [true, false]);
  const full = Array.from(
    { length: MAX_STYLE_PRESETS },
    (_, at) => ({ id: `p${at}`, name: `P${at}` }),
  );
  const atCap = idsOf({ ...options, presets: full });
  assertEquals([atCap.includes(SAVE_PRESET_ROW.id), atCap.includes(APPLY_PRESET_ID)], [
    false,
    true,
  ]);
});

Deno.test("preset name: the first free Style N, and refusals with a reason", async () => {
  assertEquals(suggestedPresetName([]), "Style 1");
  assertEquals(suggestedPresetName([{ name: "style 1" }, { name: "Style 3" }]), "Style 2");
  assertEquals(presetNameProblem("Alert", []), null);
  assertEquals(presetNameProblem("ALERT", [ALERT]), "A preset named Alert exists");
  // A Cyrillic А reads as the Latin name.
  assertEquals(presetNameProblem("Аlert", [ALERT]), "A preset named Alert exists");
  for (const name of ["", " Alert", "Alert ", "x".repeat(65), "Al\nert", "Al​ert", "‮trelA"]) {
    assertEquals(presetNameProblem(name, []), NOT_A_PRESET_NAME, JSON.stringify(name));
  }
  // Script-shaped text and prototype words are ordinary names.
  await expectPrototypeUntouched(() => {
    assertEquals(presetNameProblem("<script>alert(1)</script>", []), null);
    for (const word of PROTOTYPE_WORDS.filter((one) => one.trim() === one && one !== "")) {
      assertEquals(presetNameProblem(word, []), null, word);
    }
  });
});

Deno.test("save style as preset: keeps the first selected block's style for its name", () => {
  useBoardStore.getState().setPresetNaming(null);
  const empty = host([block("n1", "note")], 0);
  assertEquals(namePreset(empty.made), false);
  assertEquals(useBoardStore.getState().presetNaming, null);
  const red = block("n1", "note", { style: { border: "red" } });
  assertEquals(namePreset(host([red, block("s1", "sticky")]).made), true);
  const kept = useBoardStore.getState().presetNaming;
  assertEquals(kept?.kind, "note");
  assertEquals(kept?.style["border"], "red");
  // Every field the kind declares is kept, its defaults filled in.
  assert(Object.keys(kept?.style ?? {}).length > 1);
  useBoardStore.getState().setPresetNaming(null);
});

Deno.test("apply preset: one paste of its style, locked blocks left out, a gone one said", () => {
  const blocks = [block("f1", "frame"), block("s1", "sticky")];
  const ok = host(blocks);
  assertEquals(applyPreset(ok.made, portOf([ALERT]), "alert"), true);
  assertEquals(ok.pastes, [[["f1", "s1"], { border: "red", borderWidth: 4 }]]);
  const gone = host(blocks);
  assertEquals(applyPreset(gone.made, portOf([ALERT]), "calm"), false);
  assertEquals([gone.pastes, gone.said], [[], [PRESET_GONE]]);
  const locked = host([block("f1", "frame", { locked: true })]);
  assertEquals(applyPreset(locked.made, portOf([ALERT]), "alert"), false);
  assertEquals([locked.pastes, locked.said], [[], [lockedSkipped()]]);
  const nothing = host(blocks, 0);
  assertEquals(applyPreset(nothing.made, portOf([ALERT]), "alert"), false);
  assertEquals(nothing.pastes, []);
});

/**
 * The app's state as the core answers it with a vault open keeping `stylePresets`.
 */
function coreAnswer(stylePresets: readonly StylePreset[]): Record<string, unknown> {
  // Every field the core sends, at its value with nothing waiting.
  return {
    vault: {
      id: "01JB8Q00000000000000000VKT",
      name: "Studio",
      path: "C:\\Vaults\\Studio",
      stylePresets,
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
      toolbar: "always",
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
 * A bridge that saves a preset as the core does, or refuses with `refusal`, recording each.
 */
function fakeBridge(refusal?: string): CommandBridge & { sent: [string, unknown][] } {
  const sent: [string, unknown][] = [];
  return {
    sent,
    command: <Answer>(
      command: string,
      input: Readonly<Record<string, unknown>>,
      answer: Schema<Answer>,
    ) => {
      sent.push([command, input]);
      if (refusal !== undefined) return Promise.reject(new Error(refusal));
      const saved = { ...ALERT, name: String(input["name"]) };
      const read = check(answer, coreAnswer([saved]));
      return read.ok
        ? Promise.resolve(read.value)
        : Promise.reject(new Error(read.problem.message));
    },
  };
}

Deno.test("preset port: saves through the bridge, is heard, and answers a refusal", async () => {
  const read = check(APP_SNAPSHOT, coreAnswer([]));
  assert(read.ok, read.ok ? "" : `${read.problem.path} ${read.problem.message}`);
  useAppStore.getState().setApp(read.value);
  const bridge = fakeBridge();
  const port = stylePresetsPort(() => bridge);
  let heard = 0;
  const stop = port.subscribe(() => heard++);
  assertEquals(port.presets(), []);
  const kept = { kind: "note", style: { border: "red", borderWidth: 4 } };
  assertEquals(await port.save("Alert", kept), null);
  assertEquals(bridge.sent, [["vault.style.preset.save", { name: "Alert", ...kept }]]);
  assertEquals(port.presets().map((preset) => preset.name), ["Alert"]);
  assertEquals(heard, 1);
  stop();
  const refusing = stylePresetsPort(() => fakeBridge("a vault keeps at most 50 style presets"));
  assertEquals(await refusing.save("More", kept), "a vault keeps at most 50 style presets");
  assertEquals(port.presets().length, 1, "a refusal leaves the list");
});

/**
 * Where the keyboard goes as Settings comes and goes (ADR-0574): into the section shown, kept where
 * it already is inside Settings, back to the mark when nothing has taken it once Settings is left.
 * Hostile scenes (nothing to focus, a mark that is gone) change nothing and throw nothing.
 */
import { assertEquals } from "@std/assert";
import {
  type Focusable,
  restoreFocusAfterSettings,
  type SettingsFocusScene,
  takeFocusForSettings,
} from "../src/settingsFocus.ts";

/**
 * A control that says it was focused.
 */
function control(log: string[], name: string): Focusable {
  return { focus: () => void log.push(name) };
}

/**
 * A scene with the parts given, the keyboard on the body and not in Settings by default.
 */
function scene(log: string[], parts: Partial<SettingsFocusScene> = {}): SettingsFocusScene {
  return {
    onBody: true,
    insideSettings: false,
    section: control(log, "section"),
    firstControl: control(log, "first"),
    mark: control(log, "mark"),
    ...parts,
  };
}

Deno.test("settings focus: opening takes the keyboard to the section shown", () => {
  const log: string[] = [];
  assertEquals(takeFocusForSettings(scene(log)), "section");
  assertEquals(log, ["section"]);
});

Deno.test("settings focus: opening from the canvas or a removed control also takes it, not only from the body", () => {
  const log: string[] = [];
  assertEquals(takeFocusForSettings(scene(log, { onBody: false })), "section");
  assertEquals(log, ["section"]);
});

Deno.test("settings focus: with no section shown the first control takes it, with nothing to take it nothing moves", () => {
  const log: string[] = [];
  assertEquals(takeFocusForSettings(scene(log, { section: null })), "first");
  assertEquals(takeFocusForSettings(scene(log, { section: null, firstControl: null })), "none");
  assertEquals(log, ["first"]);
});

Deno.test("settings focus: a keyboard already inside Settings is left where it is", () => {
  const log: string[] = [];
  assertEquals(takeFocusForSettings(scene(log, { insideSettings: true, onBody: false })), "kept");
  assertEquals(log, []);
});

Deno.test("settings focus: leaving Settings gives the keyboard to the mark only when nothing has it", () => {
  const log: string[] = [];
  assertEquals(restoreFocusAfterSettings(scene(log)), "mark");
  assertEquals(restoreFocusAfterSettings(scene(log, { onBody: false })), "kept");
  assertEquals(restoreFocusAfterSettings(scene(log, { mark: null })), "none");
  assertEquals(log, ["mark"]);
});

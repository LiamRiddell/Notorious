/**
 * @module
 * What `app.settings.open` and `app.settings.find` do on the page (design 4.2.6, #1733): Settings
 * shows at a section or at one setting with its row flashed, a search shows the first match with
 * the field holding the words, an unknown setting is refused by name, and a hostile search shows
 * Settings and finds nothing rather than failing.
 */
import { assert, assertEquals, assertThrows } from "@std/assert";
import { NotFoundError } from "@notorious/validation/errors";
import { settingsNavigation } from "../src/settingsNavigation.ts";
import { useSettingsFocus } from "../src/settingsFocusStore.ts";
import { useAppStore } from "../src/store/appStore.ts";

/**
 * Lets the settings' words load and the search that waits for them finish.
 */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setTimeout(resolve, 5));
}

/**
 * Starts each test with Settings closed and the field empty.
 */
function reset(): void {
  useAppStore.getState().openSettings(null);
  useSettingsFocus.setState({ query: "", flash: null });
}

Deno.test("settings navigation: open shows a section, General when none is named", () => {
  reset();
  settingsNavigation.open("keyboard");
  assertEquals(useAppStore.getState().settings, "keyboard");
  settingsNavigation.open();
  assertEquals(useAppStore.getState().settings, "general");
  assertEquals(useSettingsFocus.getState().flash, null);
});

Deno.test("settings navigation: open by a setting id shows its section and asks for its flash", () => {
  reset();
  settingsNavigation.open(undefined, "wheel");
  assertEquals(useAppStore.getState().settings, "keyboard");
  assertEquals(useSettingsFocus.getState().flash?.setting, "wheel");
  const first = useSettingsFocus.getState().flash?.request ?? 0;
  // The same setting asked for twice flashes twice.
  settingsNavigation.open(undefined, "wheel");
  assertEquals((useSettingsFocus.getState().flash?.request ?? 0) > first, true);
  // The setting's section wins over a section named beside it.
  settingsNavigation.open("about", "theme");
  assertEquals(useAppStore.getState().settings, "appearance");
});

Deno.test("settings navigation: an unknown setting is refused by name and changes nothing", () => {
  reset();
  for (const id of ["nope", "constructor", "__proto__", "Wheel", ""]) {
    assertThrows(() => settingsNavigation.open(undefined, id), NotFoundError, undefined, id);
  }
  assertEquals(useAppStore.getState().settings, null);
  assertEquals(useSettingsFocus.getState().flash, null);
});

Deno.test("settings navigation: find shows the first match with the words in the field", async () => {
  reset();
  settingsNavigation.find("wheel");
  await settle();
  assertEquals(useAppStore.getState().settings, "keyboard");
  assertEquals(useSettingsFocus.getState().query, "wheel");
  assertEquals(useSettingsFocus.getState().flash?.setting, "wheel");
});

Deno.test("settings navigation: a search that finds nothing, or is hostile, still shows Settings", async () => {
  for (const query of ["zzzz", "", "x".repeat(10_000), ".*(a+)+[", "__proto__"]) {
    reset();
    settingsNavigation.find(query);
    await settle();
    assertEquals(useAppStore.getState().settings, "general", query.slice(0, 12));
    assertEquals(useSettingsFocus.getState().flash, null, query.slice(0, 12));
    assert(useSettingsFocus.getState().query.length <= 256);
  }
});

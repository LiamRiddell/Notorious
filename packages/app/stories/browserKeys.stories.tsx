/**
 * @module
 * The browser key guard (#1207, ADR-0314) on the app's screens with no board: the welcome, Home,
 * Settings and a dialog, drawn as the screens' own stories draw them. Each play function installs
 * the guard on the story's page as `main.tsx` installs it on the app's, then presses the webview's
 * keys as a person would and checks that the page took each one back: F5 and Ctrl+R never reload,
 * Ctrl+P never prints, Ctrl+= and a Ctrl wheel never zoom, and a right-click shows no browser
 * menu outside a text field. An input method composing and AltGr typing are left alone, and a key
 * a board binds is heard by the window's listener before the guard. Each runs in light and dark.
 */
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { expectEqual, expectSameList, expectTrue } from "../../../storybook/harness/assertions.ts";
import { listenForBrowserKeys } from "../src/keyboard/browserKeys.ts";
import screens from "./screens.stories.tsx";

/**
 * The screens' own arguments.
 */
type ScreenArgs = Parameters<(typeof screens)["render"]>[0];

/**
 * The documents the guard is installed on: it lives as long as the page, as in the app.
 */
const GUARDED = new WeakSet<Document>();

/**
 * Installs the guard on `page` once, as the app's entry does before its first draw.
 */
function guard(page: Document): void {
  if (GUARDED.has(page)) return;
  GUARDED.add(page);
  listenForBrowserKeys(false, page, page.defaultView ?? globalThis);
}

/**
 * Waits for the screen to draw.
 */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 50));
}

/**
 * Presses a key on `target` and answers whether the page took it back from the webview.
 */
function pressed(target: Element, init: KeyboardEventInit): boolean {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * Checks the webview's keys and the Ctrl wheel are taken back on `target`, and ordinary typing,
 * an input method and AltGr are not.
 */
function checkKeys(target: Element, where: string): void {
  const keys: [string, KeyboardEventInit][] = [
    ["F5", { key: "F5", code: "F5" }],
    ["Ctrl+R", { key: "r", code: "KeyR", ctrlKey: true }],
    ["Ctrl+Shift+R", { key: "R", code: "KeyR", ctrlKey: true, shiftKey: true }],
    ["Ctrl+P", { key: "p", code: "KeyP", ctrlKey: true }],
    ["Ctrl+=", { key: "=", code: "Equal", ctrlKey: true }],
    ["Ctrl+-", { key: "-", code: "Minus", ctrlKey: true }],
    ["Ctrl+0", { key: "0", code: "Digit0", ctrlKey: true }],
    ["Alt+ArrowLeft", { key: "ArrowLeft", code: "ArrowLeft", altKey: true }],
    ["Ctrl+U", { key: "u", code: "KeyU", ctrlKey: true }],
  ];
  for (const [name, init] of keys) {
    expectTrue(pressed(target, init), `${where}: ${name} is taken back from the webview`);
  }
  const composing = { key: "p", code: "KeyP", ctrlKey: true, isComposing: true };
  expectEqual(pressed(target, composing), false, `${where}: an input method keeps its press`);
  const altGraph = { key: "}", code: "Digit0", ctrlKey: true, altKey: true };
  expectEqual(pressed(target, altGraph), false, `${where}: AltGr types`);
  expectEqual(pressed(target, { key: "a", code: "KeyA" }), false, `${where}: a letter types`);
  const zoom = new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true });
  target.dispatchEvent(zoom);
  expectTrue(zoom.defaultPrevented, `${where}: a Ctrl wheel never zooms the page`);
  const scroll = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 40 });
  target.dispatchEvent(scroll);
  expectEqual(scroll.defaultPrevented, false, `${where}: a wheel still scrolls`);
}

/**
 * Right-clicks `target` and answers whether the browser's menu was kept from showing.
 */
function rightClicked(target: Element): boolean {
  const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
}

/**
 * A story of `screen` whose play function presses the webview's keys on the screen's page and,
 * when it has one, in its first text field.
 */
function guarded(screen: ScreenArgs["screen"], name: string): Story<ScreenArgs> {
  return {
    name,
    args: { screen },
    play: async (context: PlayContext<ScreenArgs>) => {
      const page = context.canvasElement.ownerDocument;
      guard(page);
      await settle();
      checkKeys(page.body, name);
      expectTrue(rightClicked(context.canvasElement), `${name}: empty space shows no browser menu`);
      const field = page.querySelector("input[type='text'], input:not([type]), textarea");
      if (field === null) return;
      checkKeys(field, `${name}, in a text field`);
      expectEqual(rightClicked(field), false, `${name}: a text field keeps cut, copy and paste`);
    },
  };
}

/**
 * The screens' own drawing, under the guard's title.
 */
const meta: StoryMeta<ScreenArgs> = {
  title: "App/Browser keys",
  render: screens.render,
  args: { screen: "welcome" },
  parameters: { layout: "fullscreen" },
};

export default meta;

export const Welcome = guarded("welcome", "Welcome");
export const Onboarding = guarded("onboarding-vault", "Onboarding");
export const Launcher = guarded("launcher", "Vault launcher");
export const ProjectHome = guarded("project", "Project home");
export const Settings = guarded("settings-general", "Settings");
export const SettingsKeyboard = guarded("settings-keyboard", "Settings, Keyboard");
export const Dialog = guarded("new-project", "A dialog with a text field");

/**
 * A key the board binds is the board's: the window's listener in the capture phase (the
 * shortcut dispatcher) hears Ctrl+= before the guard, and a board card's right-click opens the
 * card's own menu, not the browser's.
 */
export const BoardKeysFirst: Story<ScreenArgs> = {
  name: "A key the board binds is heard first",
  args: { screen: "project" },
  play: async (context: PlayContext<ScreenArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const window = page.defaultView ?? globalThis;
    guard(page);
    await settle();
    const heard: boolean[] = [];
    const dispatcher = (event: Event) => void heard.push(event.defaultPrevented);
    window.addEventListener("keydown", dispatcher, { capture: true });
    try {
      expectTrue(pressed(page.body, { key: "=", code: "Equal", ctrlKey: true }), "taken back");
    } finally {
      window.removeEventListener("keydown", dispatcher, { capture: true });
    }
    expectSameList(heard, [false], "the dispatcher heard Ctrl+= before the guard prevented it");
    const card = page.querySelector(".nui-board-card [class*='title']");
    expectTrue(card !== null, "the project shows a board card");
    if (card === null) return;
    expectTrue(rightClicked(card), "the card's right-click is the card's");
    await settle();
    const rows = [...page.querySelectorAll("[role='menuitem']")].map((row) => row.textContent);
    expectTrue(rows.some((row) => row?.startsWith("Rename board") === true), "its menu opens");
    page.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  },
};

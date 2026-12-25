/**
 * @module
 * The return pill part (`Nui.ReturnPill`, #4328) in light and dark: at rest, at the width of the
 * narrowest panel, with the keyboard, with motion reduced, and put away, which gives the keyboard
 * back to where it was, also in a browser that gives a pressed button no focus. The story named as
 * a sentence is the ticket's scenario of the same name. Story files import only their own package
 * and the harness (ADR-0020).
 */
import { type ReactNode, useState } from "react";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";
import { mark, marked, nothing } from "./kitPlay.ts";

/**
 * What the pill of the ticket's scenario says.
 */
const TEXT = "23 changes since you last looked";

/**
 * The props of a story: which scene it draws.
 */
interface SceneArgs {
  readonly scene: "states" | "live";
}

/**
 * A pill under two controls, gone once it is put away.
 */
function LivePill(): ReactNode {
  const [shown, setShown] = useState(true);
  return (
    <div style={{ display: "grid", justifyItems: "start", gap: 16 }}>
      <Nui.Button variant="outline" onClick={nothing}>Share</Nui.Button>
      <Nui.Button variant="outline" onClick={() => setShown(true)}>Come back</Nui.Button>
      {shown && (
        <Nui.ReturnPill
          text={TEXT}
          openLabel="Show"
          onOpen={() => mark("opened")}
          closeLabel="Close"
          onClose={() => setShown(false)}
        />
      )}
    </div>
  );
}

/**
 * The pill with room, and in a place as narrow as the narrowest panel.
 */
function EveryState(): ReactNode {
  const pill = { openLabel: "Show", onOpen: nothing, closeLabel: "Close", onClose: nothing };
  return (
    <div style={{ display: "grid", justifyItems: "start", gap: 16 }}>
      <Nui.ReturnPill text={TEXT} {...pill} />
      <div style={{ width: "var(--sidebar-width)" }}>
        <Nui.ReturnPill text="1,204 changes since you last looked" {...pill} />
      </div>
    </div>
  );
}

const meta: StoryMeta<SceneArgs> = {
  title: "Kit/Return pill",
  render: ({ scene }) => (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Return pill</h1>
      {scene === "states" ? <EveryState /> : <LivePill />}
    </div>
  ),
  args: { scene: "live" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The button named `name`, by its words or its label.
 */
function buttonNamed(root: HTMLElement, name: string): HTMLElement {
  return expectDefined(
    [...root.querySelectorAll<HTMLElement>("button")].find((button) =>
      (button.getAttribute("aria-label") ?? button.textContent?.trim()) === name
    ),
    `the button ${name}`,
  );
}

/**
 * Presses `key` on the part that has the keyboard, and what the browser does with it on a button.
 */
function press(key: string): void {
  const target = document.activeElement;
  target?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  if (key === "Enter" && target instanceof HTMLElement) target.click();
}

/**
 * Waits for the pill to leave the page.
 */
function gone(root: HTMLElement): Promise<void> {
  return waitUntil(() => root.querySelector(".nui-return-pill") === null, "the pill to be gone");
}

/**
 * Each pill keeps its words and both its buttons inside itself, and itself inside its place.
 */
function checkStates(root: HTMLElement): void {
  const pills = [...root.querySelectorAll<HTMLElement>(".nui-return-pill")];
  expectEqual(pills.length, 2, "the pills");
  for (const pill of pills) {
    const box = pill.getBoundingClientRect();
    const place = expectDefined(pill.parentElement ?? undefined, "its place");
    expectTrue(box.right <= place.getBoundingClientRect().right + 1, "it is inside its place");
    const buttons = [...pill.querySelectorAll("button")];
    expectEqual(buttons.length, 2, "its buttons");
    for (const button of buttons) {
      expectTrue(button.getBoundingClientRect().right <= box.right, "a button is inside the pill");
    }
  }
}

export const States: Story<SceneArgs> = {
  name: "With room, and at the narrowest panel's width",
  args: { scene: "states" },
  play: (context: PlayContext<SceneArgs>) => {
    checkStates(context.canvasElement);
    expectTrue(context.canvasElement.textContent?.includes(TEXT) === true, "its words show");
    return Promise.resolve();
  },
};

export const ReducedMotion: Story<SceneArgs> = {
  name: "Reduced motion",
  args: { scene: "states" },
  play: (context: PlayContext<SceneArgs>) =>
    withReducedMotion(() => Promise.resolve(checkStates(context.canvasElement))),
};

export const Keyboard: Story<SceneArgs> = {
  name: "Keyboard: moving inside the pill does not forget where it came from",
  play: async (context: PlayContext<SceneArgs>) => {
    const root = context.canvasElement;
    const share = buttonNamed(root, "Share");
    share.focus();
    const show = buttonNamed(root, "Show");
    show.focus({ focusVisible: true });
    press("Enter");
    expectTrue(marked(document, "opened"), "Enter opens it");
    buttonNamed(root, "Close").focus({ focusVisible: true });
    press("Enter");
    await gone(root);
    expectTrue(document.activeElement === share, "the keyboard is back on Share");
  },
};

export const OpenOrPutAway: Story<SceneArgs> = {
  name: "The return pill can be opened or put away",
  play: async (context: PlayContext<SceneArgs>) => {
    const root = context.canvasElement;
    const pill = root.querySelector(".nui-return-pill");
    expectTrue(
      pill?.querySelector(".nui-banner__title")?.textContent === TEXT,
      "it says what changed",
    );
    await waitUntil(
      () => pill?.querySelector('[role="status"]')?.textContent === TEXT,
      "the status to say it to a screen reader",
    );
    buttonNamed(root, "Show").click();
    expectTrue(marked(document, "opened"), "Show opens it");
    const share = buttonNamed(root, "Share");
    share.focus();
    const close = buttonNamed(root, "Close");
    close.focus();
    close.click();
    await gone(root);
    expectTrue(document.activeElement === share, "the keyboard is back where it was");
  },
};

/**
 * Safari gives a pressed button no focus and takes it from the control that had it, so the only
 * word of where the keyboard was is the press itself.
 */
export const NoFocusOnPress: Story<SceneArgs> = {
  name: "Put away by a press that moves no focus",
  play: async (context: PlayContext<SceneArgs>) => {
    const root = context.canvasElement;
    const share = buttonNamed(root, "Share");
    share.focus();
    const close = buttonNamed(root, "Close");
    close.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    share.blur();
    expectTrue(document.activeElement === document.body, "nothing has the keyboard");
    close.click();
    await gone(root);
    expectTrue(document.activeElement === share, "the keyboard is back where it was");
  },
};

export const NoPlaceKnown: Story<SceneArgs> = {
  name: "Put away when the keyboard was nowhere",
  play: async (context: PlayContext<SceneArgs>) => {
    const root = context.canvasElement;
    const close = buttonNamed(root, "Close");
    close.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
    close.click();
    await gone(root);
    expectTrue(document.activeElement === document.body, "the pill moves the keyboard nowhere");
  },
};

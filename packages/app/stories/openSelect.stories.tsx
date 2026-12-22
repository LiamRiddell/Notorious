/**
 * @module
 * The adversarial cases of the app's Select that opens (openSelect.tsx, #3005), in both themes:
 * hostile labels and values (script-shaped text, a very long label, prototype words, more than a
 * hundred options, a value that is no option) are only text; options that vanish while the list is
 * open leave no open list and no swallowed Escape; and a Select that goes while its list is open
 * leaves no listener on the window. Each play drives the real control.
 */
import { type ReactNode, useEffect, useState } from "react";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { animationFrames } from "../../../storybook/harness/gestures.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { OpenSelect } from "../src/openSelect.tsx";

/**
 * What a story plays: which hostile case the Select is drawn for.
 */
interface SelectArgs {
  readonly mode: "hostile" | "vanishing" | "unmounted";
}

/**
 * Words the person would never type, as a label or a value.
 */
const HOSTILE_LABEL = "<script>globalThis.pwned = 1</script><img src=x onerror=globalThis.pwned=1>";

/**
 * The options of a case: hostile first, then enough to pass the kit's hundred.
 */
function optionsOf(mode: SelectArgs["mode"]): { value: string; label: string }[] {
  if (mode !== "hostile") return [{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }];
  return [
    { value: "__proto__", label: HOSTILE_LABEL },
    { value: "constructor", label: "x".repeat(2_500) },
    ...Array.from({ length: 150 }, (_unused, at) => ({ value: `n${at}`, label: `Option ${at}` })),
  ];
}

/**
 * A Select in a page that can empty its options or remove it, when the play says so.
 */
function Harness(props: SelectArgs): ReactNode {
  const [options, setOptions] = useState(() => optionsOf(props.mode));
  const [present, setPresent] = useState(true);
  const [chosen, setChosen] = useState<string>("");
  useEffect(() => {
    const empty = () => setOptions([]);
    const remove = () => setPresent(false);
    globalThis.addEventListener("story:empty-options", empty);
    globalThis.addEventListener("story:remove-select", remove);
    return () => {
      globalThis.removeEventListener("story:empty-options", empty);
      globalThis.removeEventListener("story:remove-select", remove);
    };
  }, []);
  return (
    <div className="nui-app nui-root h-screen bg-background p-6">
      {!present ? null : (
        <OpenSelect
          label="Hostile"
          value="a value that is no option"
          options={options}
          onValueChange={setChosen}
        />
      )}
      <p data-chosen="">{chosen}</p>
    </div>
  );
}

const meta: StoryMeta<SelectArgs> = {
  title: "App/Select that opens",
  render: (args) => <Harness {...args} />,
  args: { mode: "hostile" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The trigger of the Select under test.
 */
function trigger(page: Document): HTMLButtonElement | null {
  return page.querySelector<HTMLButtonElement>('[role="combobox"][aria-label="Hostile"]');
}

/**
 * Presses the trigger, as a pointer does.
 */
function open(page: Document): void {
  trigger(page)?.click();
}

/**
 * Dispatches an Escape on the page and answers whether anything stopped it.
 */
function escapeStopped(page: Document): boolean {
  const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  page.body.dispatchEvent(key);
  return key.defaultPrevented;
}

export const HostileLabelsAreText: Story<SelectArgs> = {
  name:
    "Script-shaped, very long and prototype words are only text, and a hundred options are drawn at most",
  args: { mode: "hostile" },
  play: async (context: PlayContext<SelectArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(() => trigger(page) !== null, "the Select");
    open(page);
    await waitUntil(() => page.querySelector("[role='listbox']") !== null, "the list opens");
    const rows = page.querySelectorAll("[role='option']");
    expectTrue(rows.length <= 100, `at most a hundred options are drawn, not ${rows.length}`);
    expectTrue(
      (rows[0]?.textContent ?? "").includes("<script>"),
      "script-shaped text is shown as the text it is",
    );
    expectTrue(
      page.querySelector("[role='listbox'] script, [role='listbox'] img") === null,
      "no element came of the text",
    );
    expectEqual(Reflect.get(globalThis, "pwned"), undefined, "nothing ran");
    // Choosing the row named like an inherited property is a choice like any other.
    rows[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await waitUntil(() => page.querySelector("[role='listbox']") === null, "a choice closes it");
    expectEqual(page.querySelector("[data-chosen]")?.textContent, "__proto__");
    expectEqual(Reflect.get(Object.prototype, "polluted"), undefined, "the prototype is intact");
  },
};

export const VanishingOptions: Story<SelectArgs> = {
  name: "Options that vanish while the list is open leave no open list and no swallowed Escape",
  args: { mode: "vanishing" },
  play: async (context: PlayContext<SelectArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(() => trigger(page) !== null, "the Select");
    open(page);
    await waitUntil(() => page.querySelector("[role='listbox']") !== null, "the list opens");
    globalThis.dispatchEvent(new Event("story:empty-options"));
    await waitUntil(() => page.querySelector("[role='listbox']") === null, "the list is gone");
    expectEqual(trigger(page)?.getAttribute("aria-expanded"), "false", "the trigger says closed");
    // The list leaves the page when React commits, and the window listener for Escape is taken off in
    // the passive effect cleanup that follows, a frame or more later on a busy machine; the Escape is
    // sent once that has had its frames, so the check is of the state the Select settles in.
    await animationFrames(5);
    expectTrue(!escapeStopped(page), "the next Escape is nobody's but the page's");
    // A press on the empty Select opens nothing.
    open(page);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expectEqual(trigger(page)?.getAttribute("aria-expanded"), "false", "an empty list stays shut");
  },
};

export const RemovedWhileOpen: Story<SelectArgs> = {
  name: "A Select removed while its list is open leaves no listener on the window",
  args: { mode: "unmounted" },
  play: async (context: PlayContext<SelectArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await waitUntil(() => trigger(page) !== null, "the Select");
    // Counts the capture listeners the Select puts on the window and takes off.
    let live = 0;
    const add = globalThis.addEventListener.bind(globalThis);
    const remove = globalThis.removeEventListener.bind(globalThis);
    const counted = (type: string, options: boolean | AddEventListenerOptions | undefined) =>
      (type === "pointerdown" || type === "keydown") &&
      (options === true || (typeof options === "object" && options.capture === true));
    Object.defineProperty(globalThis, "addEventListener", {
      configurable: true,
      value: (
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | AddEventListenerOptions,
      ) => {
        if (counted(type, options)) live += 1;
        add(type, listener, options);
      },
    });
    Object.defineProperty(globalThis, "removeEventListener", {
      configurable: true,
      value: (
        type: string,
        listener: EventListenerOrEventListenerObject,
        options?: boolean | EventListenerOptions,
      ) => {
        if (counted(type, options)) live -= 1;
        remove(type, listener, options);
      },
    });
    try {
      open(page);
      await waitUntil(() => page.querySelector("[role='listbox']") !== null, "the list opens");
      expectTrue(live > 0, "an open list listens for Escape and a press outside");
      globalThis.dispatchEvent(new Event("story:remove-select"));
      await waitUntil(() => trigger(page) === null, "the Select is gone");
      await new Promise((resolve) => setTimeout(resolve, 50));
      expectEqual(live, 0, "no listener of the Select is left on the window");
      expectTrue(!escapeStopped(page), "Escape is no longer swallowed");
    } finally {
      Object.defineProperty(globalThis, "addEventListener", { configurable: true, value: add });
      Object.defineProperty(globalThis, "removeEventListener", {
        configurable: true,
        value: remove,
      });
    }
  },
};

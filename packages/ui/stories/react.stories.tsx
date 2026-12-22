/**
 * @module
 * Every component of `@notorious/ui/react`, in each of its states, in light and dark (#1378):
 * the icon, the buttons, the text field, the glass panel and toolbar, the context menu, the
 * toast, the dialog and the provider that lets tooltips show. Each state of the `STORIES` list
 * (src/react/stories.tsx, which packages/ui/tests/react.test.tsx also renders) is a story here,
 * and the interactive ones are played: a press reaches its handler, typing reaches the field,
 * a menu item runs, Escape closes the dialog and focus shows a tooltip. The accessibility check
 * runs on each as it does on every story.
 */
import { type ReactNode, useState } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import {
  Button as KitButton,
  ContextMenu as KitContextMenu,
  Dialog as KitDialog,
  IconButton as KitIconButton,
  KitProvider,
  STORIES,
  TextField as KitTextField,
} from "../react.ts";
import { mark, marked, nextFrame, press, waitFor } from "./kitPlay.ts";

/**
 * A story's arguments: the state to draw, by its name in `STORIES` or in `PLAYED`.
 */
interface ReactArgs {
  readonly state: string;
}

/**
 * A text field that keeps what is typed, as a screen holding its value does.
 */
function TypedField(): ReactNode {
  const [value, setValue] = useState("");
  return (
    <KitTextField
      label="Board name"
      value={value}
      placeholder="Trip budget"
      hint={value === "" ? "Name the board" : `Will be saved as ${value}`}
      onChange={setValue}
    />
  );
}

/**
 * The states that are played, beyond the drawn ones of `STORIES`, by name.
 */
const PLAYED: Readonly<Record<string, () => ReactNode>> = {
  "Button, pressed": () => (
    <KitButton variant="primary" onClick={() => mark("Created")}>Create vault</KitButton>
  ),
  "Icon button, with its tooltip": () => (
    <KitIconButton
      icon="undo-2"
      label="Undo"
      onClick={() => mark("Undone")}
    />
  ),
  "Text field, typed in": () => <TypedField />,
  "Context menu, chosen": () => (
    <KitContextMenu
      x={40}
      y={40}
      onClose={() => mark("Menu closed")}
      items={[
        { label: "Undo", icon: "undo-2", shortcut: "Ctrl+Z", run: () => mark("Ran Undo") },
        { label: "Delete", icon: "trash-2", danger: true, run: () => mark("Ran Delete") },
      ]}
    />
  ),
  Dialog: () => (
    <KitDialog
      open
      title="Delete Trip budget?"
      description="It moves to Deleted, where you can bring it back for 30 days."
      onClose={() => mark("Dialog closed")}
      actions={
        <>
          <KitButton variant="ghost" onClick={() => mark("Kept")}>Keep it</KitButton>
          <KitButton variant="danger" onClick={() => mark("Deleted")}>Delete</KitButton>
        </>
      }
    >
      <p className="m-0 text-body">Its 12 blocks go with it.</p>
    </KitDialog>
  ),
};

/**
 * What the state named `state` draws, or undefined for a name neither list holds.
 */
function drawingOf(state: string): (() => ReactNode) | undefined {
  if (Object.hasOwn(PLAYED, state)) return PLAYED[state];
  return STORIES.find((story) => story.name === state)?.render;
}

/**
 * Draws a state inside the provider, in the app's root, under headings that name it.
 */
function ReactStory(props: ReactArgs): ReactNode {
  const draw = drawingOf(props.state);
  return (
    <KitProvider>
      <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 24 }}>
        <h1 className="sr-only">Kit components</h1>
        <h2 className="sr-only">{props.state}</h2>
        {draw === undefined ? <p>No state named {props.state}</p> : draw()}
      </div>
    </KitProvider>
  );
}

/**
 * The stories' title and layout.
 */
const meta: StoryMeta<ReactArgs> = {
  title: "Kit/React",
  render: (args) => <ReactStory {...args} />,
  args: { state: "Icon" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * A story of one state whose play function checks the page shows `texts`, then runs `act`.
 */
function state(
  name: string,
  texts: readonly string[],
  act?: (root: HTMLElement) => void | Promise<void>,
): Story<ReactArgs> {
  return {
    name,
    args: { state: name },
    play: async (context: PlayContext<ReactArgs>) => {
      expectTrue(drawingOf(name) !== undefined, `there is a drawing of ${name}`);
      // The menu and the dialog draw in a layer outside the story's element.
      const page = context.canvasElement.ownerDocument.body;
      for (const text of texts) {
        expectTrue((page.textContent ?? "").includes(text), `${name} shows "${text}"`);
      }
      await act?.(context.canvasElement);
    },
  };
}

/**
 * Types `text` into the story's text field the way a person does, one key's input at a time.
 */
async function typeInto(root: HTMLElement, text: string): Promise<void> {
  const field = root.querySelector("input");
  expectTrue(field !== null, "there is a field to type in");
  if (field === null) return;
  field.focus();
  // React reads a field's value through the setter its prototype has, so set it that way.
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  for (let length = 1; length <= text.length; length += 1) {
    setter?.call(field, text.slice(0, length));
    field.dispatchEvent(new Event("input", { bubbles: true }));
    await nextFrame();
  }
}

/**
 * Presses Escape where the keyboard is.
 */
function pressEscape(page: Document): void {
  const target = page.activeElement ?? page.body;
  target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
}

export const Icon = state("Icon", []);
export const IconEverySize = state("Icon, every size", [
  "xs 14",
  "sm 16",
  "md 18",
  "lg 20",
  "xl 24",
], (root) => {
  for (const size of ["xs", "sm", "md", "lg", "xl"]) {
    const row = root.querySelector(`[data-icon-row='${size}']`);
    expectTrue(row !== null, `there is a row for ${size}`);
  }
  // Every glyph in a row is drawn at that row's size, in one box.
  const widths = [...root.querySelectorAll("[data-icon-row] svg")].map((icon) =>
    icon.getAttribute("width")
  );
  expectTrue(
    widths.every((width) => ["14", "16", "18", "20", "24"].includes(width ?? "")),
    "whole sizes",
  );
});
export const IconRestAndSelected = state("Icon, rest and selected", [
  "Regular at rest",
  "Fill, selected",
], (root) => {
  const rest = root.querySelector("[data-icon-row='rest'] svg");
  const selected = root.querySelector("[data-icon-row='selected'] svg");
  expectTrue(rest?.getAttribute("data-filled") === null, "the rest form is not the fill");
  expectTrue(selected?.getAttribute("data-filled") === "true", "the selected form is the fill");
});
export const ButtonPrimary = state("Button, primary", ["Create vault"]);
export const ButtonSecondaryWithIcon = state("Button, secondary with icon", ["New board"]);
export const ButtonGhost = state("Button, ghost", ["Cancel"]);
export const ButtonDanger = state("Button, danger", ["Delete"]);
export const ButtonDisabled = state("Button, disabled", ["Saving"], (root) => {
  const button = root.querySelector("button");
  expectTrue(button?.disabled === true, "the disabled button can't be pressed");
});
export const ButtonPressed = state(
  "Button, pressed",
  ["Create vault"],
  press("button", "Created"),
);
export const IconButtonState = state("Icon button", [], (root) => {
  expectTrue(root.querySelector("button[aria-label='Undo']") !== null, "the button is named");
});
export const IconButtonPressedState = state("Icon button, pressed", [], (root) => {
  const button = root.querySelector("button[aria-label='Note']");
  expectTrue(button?.getAttribute("aria-pressed") === "true", "the button says it is pressed");
});
export const IconButtonWithItsTooltip = state(
  "Icon button, with its tooltip",
  [],
  async (root) => {
    const button = root.querySelector<HTMLElement>("button[aria-label='Undo']");
    expectTrue(button !== null, "there is an Undo button");
    button?.focus();
    // The provider opens a tooltip on focus at once; on hover it waits 400 ms.
    await waitFor(
      () => root.ownerDocument.querySelector("[role='tooltip']") !== null,
      "focus opens the tooltip",
    );
    expectTrue(
      (root.ownerDocument.querySelector("[role='tooltip']")?.textContent ?? "").includes("Undo"),
      "focus shows the Undo tooltip",
    );
    press("button[aria-label='Undo']", "Undone")(root);
  },
);
export const TextFieldWithHint = state("Text field with hint", [
  "Location",
  "The vault is made inside this folder",
]);
export const TextFieldWithError = state("Text field with error", [
  "Name",
  "A vault name has no slashes",
], (root) => {
  const field = root.querySelector("input");
  expectTrue(field?.getAttribute("aria-invalid") === "true", "the field says it is invalid");
});
export const TextFieldTypedIn = state(
  "Text field, typed in",
  ["Board name", "Name the board"],
  async (root) => {
    await typeInto(root, "Itinerary");
    await waitFor(
      () => (root.textContent ?? "").includes("Will be saved as Itinerary"),
      "the field shows what was typed",
    );
  },
);
export const Panel = state("Panel", ["Trip budget"], (root) => {
  expectTrue(root.querySelector("[role='group'][aria-label='Board']") !== null, "a named panel");
});
export const Toolbar = state("Toolbar", [], (root) => {
  const toolbar = root.querySelector("[role='toolbar'][aria-label='Tools']");
  expectTrue(toolbar?.getAttribute("aria-orientation") === "vertical", "a vertical toolbar");
});
export const ContextMenu = state("Context menu", ["Undo", "Delete", "Ctrl+Z"]);
export const ContextMenuChosen = state(
  "Context menu, chosen",
  ["Undo", "Delete"],
  async (root) => {
    const page = root.ownerDocument;
    await waitFor(() => page.querySelector("[role='menuitem']") !== null, "the menu opens");
    const item = [...page.querySelectorAll<HTMLElement>("[role='menuitem']")]
      .find((each) => (each.textContent ?? "").includes("Undo"));
    expectTrue(item !== undefined, "the menu has an Undo item");
    item?.click();
    await waitFor(() => marked(page, "Ran Undo"), "choosing Undo runs it");
  },
);
export const Toast = state("Toast", ["Board created"]);
export const ToastDanger = state("Toast, danger", ["The vault could not be saved"]);
export const Dialog = state(
  "Dialog",
  ["Delete Trip budget?", "Its 12 blocks go with it.", "Keep it", "Delete"],
  async (root) => {
    const page = root.ownerDocument;
    await waitFor(() => page.querySelector("[role='dialog']") !== null, "the dialog opens");
    press("[role='dialog'] button:not([data-slot='dialog-close'])", "Kept")(root);
    pressEscape(page);
    await waitFor(() => marked(page, "Dialog closed"), "Escape closes the dialog");
  },
);

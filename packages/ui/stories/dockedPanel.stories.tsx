/**
 * @module
 * The docked panel part on its own (`Nui.DockedPanel`, design specification §4.7, ADR-0686), in
 * light and dark: it slides in at the width of its group, cross fades in the place of one that left
 * in the same commit, and leaves closing and inert; the keyboard goes to its first field, a field
 * with words keeps its own Escape, and Escape gives the keyboard back to the opener; with Reduce
 * motion on it is gone at once. `Board/Docked panels` plays it on a full board, beside the zoom
 * card and the board's own keys, and keeps its pictures. Story files import only their own package
 * and the harness (ADR-0020).
 */
import { type ReactNode, useState } from "react";
import { expectDefined, expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { type DockedPanelWidth, Nui } from "../kit.ts";

/**
 * The panels of the scene, one of each width group.
 */
const PANELS: readonly { readonly title: string; readonly width: DockedPanelWidth }[] = [
  { title: "Frames", width: "list" },
  { title: "Comments", width: "comments" },
  { title: "Record", width: "inspector" },
];

/**
 * An opener for each panel, and the one panel that is open.
 */
function Scene(): ReactNode {
  const [open, setOpen] = useState<string | null>(null);
  const shown = PANELS.find((panel) => panel.title === open);
  return (
    <div style={{ position: "relative", height: 640 }}>
      <div style={{ display: "flex", gap: "var(--space-2)" }}>
        {PANELS.map((panel) => (
          <Nui.Button key={panel.title} onClick={() => setOpen(panel.title)}>
            {`Open ${panel.title}`}
          </Nui.Button>
        ))}
      </div>
      {shown === undefined ? null : (
        <Nui.DockedPanel
          key={shown.title}
          title={shown.title}
          width={shown.width}
          name="story-panel"
          closeLabel={`Close ${shown.title}`}
          onClose={() => setOpen(null)}
        >
          <Nui.Input aria-label={`Search ${shown.title}`} />
          <Nui.Button variant="ghost">Tokyo</Nui.Button>
        </Nui.DockedPanel>
      )}
    </div>
  );
}

const meta: StoryMeta<Record<string, never>> = {
  title: "Kit/Docked panel",
  render: () => (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32 }}>
      <h1 className="sr-only">Docked panel</h1>
      <Scene />
    </div>
  ),
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The open panel, or nothing.
 */
function panelIn(root: HTMLElement): HTMLElement | null {
  return root.querySelector<HTMLElement>("[data-docked-panel]");
}

/**
 * Presses the opener of the panel called `title` and answers the opener and the open panel.
 */
async function openPanel(
  root: HTMLElement,
  title: string,
): Promise<{ readonly opener: HTMLElement; readonly panel: HTMLElement }> {
  const opener = expectDefined(
    [...root.querySelectorAll<HTMLElement>("button")]
      .find((button) => button.textContent === `Open ${title}`),
    `the opener of ${title}`,
  );
  opener.focus();
  opener.click();
  await waitUntil(() => panelIn(root)?.getAttribute("aria-label") === title, `${title} open`);
  return { opener, panel: expectDefined(panelIn(root) ?? undefined, title) };
}

/**
 * The panel's Close button.
 */
function closeOf(panel: HTMLElement): HTMLElement {
  return expectDefined(
    panel.querySelector<HTMLElement>("[data-docked-close]") ?? undefined,
    "the Close button",
  );
}

/**
 * Presses `key` on the part that has the keyboard.
 */
function press(key: string): void {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
  );
}

/**
 * It slides in, one that takes its place cross fades, each is as wide as its group's token, and it
 * leaves closing and inert before it is gone.
 */
export const States: Story<Record<string, never>> = {
  name: "Enters, is replaced and leaves",
  // It ends with the panel closed, so there is nothing to picture; `Board/Docked panels` has them.
  tags: ["unsteady-picture"],
  play: async ({ canvasElement }: PlayContext<Record<string, never>>) => {
    const first = await openPanel(canvasElement, "Frames");
    expectEqual(first.panel.dataset["enter"], "slide", "how the first panel enters");
    expectEqual(first.panel.offsetWidth, 280, "a list panel's width");
    expectEqual(closeOf(first.panel).getAttribute("aria-label"), "Close Frames", "Close's name");
    const second = await openPanel(canvasElement, "Comments");
    expectEqual(second.panel.dataset["enter"], "swap", "how one taking its place enters");
    expectEqual(second.panel.offsetWidth, 360, "a comments panel's width");
    const third = await openPanel(canvasElement, "Record");
    expectEqual(third.panel.offsetWidth, 400, "an inspector panel's width");
    closeOf(third.panel).click();
    expectTrue(third.panel.hasAttribute("data-menu-closing"), "the panel marked closing");
    expectTrue(third.panel.hasAttribute("inert"), "the leaving panel inert");
    expectEqual(panelIn(canvasElement), third.panel, "the panel while it leaves");
    await waitUntil(() => panelIn(canvasElement) === null, "the panel gone");
  },
};

/**
 * The keyboard goes to the first field; a field with words keeps its own Escape; an empty one lets
 * Escape close the panel, and the opener has the keyboard again.
 */
export const Keyboard: Story<Record<string, never>> = {
  name: "Takes the keyboard and gives it back",
  // It ends with the panel closed, so there is nothing to picture; `Board/Docked panels` has them.
  tags: ["unsteady-picture"],
  play: async ({ canvasElement }: PlayContext<Record<string, never>>) => {
    const { opener, panel } = await openPanel(canvasElement, "Frames");
    const field = expectDefined(panel.querySelector("input") ?? undefined, "the search field");
    expectEqual(document.activeElement, field, "the part with the keyboard");
    field.value = "Tokyo";
    press("Escape");
    expectTrue(!panel.hasAttribute("data-menu-closing"), "a field with words keeps its Escape");
    field.value = "";
    press("Escape");
    await waitUntil(() => panelIn(canvasElement) === null, "the panel closed by Escape");
    expectEqual(document.activeElement, opener, "the part with the keyboard after Escape");
  },
};

/**
 * With Reduce motion on the panel does not wait to leave: it is never marked closing.
 */
export const ReducedMotion: Story<Record<string, never>> = {
  name: "Is gone at once with Reduce motion",
  // It ends with the panel closed, so there is nothing to picture; `Board/Docked panels` has them.
  tags: ["unsteady-picture"],
  play: async ({ canvasElement }: PlayContext<Record<string, never>>) => {
    await withReducedMotion(async () => {
      const { opener, panel } = await openPanel(canvasElement, "Frames");
      closeOf(panel).click();
      expectTrue(!panel.hasAttribute("data-menu-closing"), "no closing beat");
      await waitUntil(() => panelIn(canvasElement) === null, "the panel gone");
      expectEqual(document.activeElement, opener, "the part with the keyboard");
    });
  },
};

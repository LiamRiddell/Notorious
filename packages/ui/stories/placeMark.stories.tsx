/**
 * @module
 * The outline where a block was (`Nui.PlaceMark`, #4329, ADR-0686), in light and dark: it stands
 * dashed and named on the whole of its place, its line as wide on a small place as on a large one;
 * it fades out when told to leave; the keyboard passes it by. Story files import only their own
 * package and the harness (ADR-0020).
 */
import { type ReactNode, useState } from "react";
import {
  expectDefined,
  expectEqual,
  expectSameList,
  expectTrue,
} from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { Nui } from "../kit.ts";

/**
 * Which scene a story draws.
 */
interface MarkArgs {
  readonly scene: "zooms" | "leaving" | "between";
}

type Play = PlayContext<MarkArgs>;

/**
 * A place on the board, `width` screen pixels wide, for a mark to fill.
 */
function Place(
  { width, children }: { readonly width: number; readonly children: ReactNode },
): ReactNode {
  return (
    <div data-place={width} style={{ position: "relative", width, height: Math.min(width, 280) }}>
      {children}
    </div>
  );
}

/**
 * The scene of a story: a page with its name, and the places on it. It cuts off a place wider than
 * the window, as the board does.
 */
function Scene({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <div className="nui-app nui-root" style={{ minHeight: "100vh", padding: 32, overflow: "clip" }}>
      <h1 className="sr-only">Place mark</h1>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
        {children}
      </div>
    </div>
  );
}

/**
 * The marks on the page, by the names a screen reader finds them under.
 */
function marksIn(root: HTMLElement): readonly HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('[role="img"][aria-label]')];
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
 * The widths of one sticky's place at 25, 100 and 400% zoom.
 */
const PLACES: readonly number[] = [50, 200, 800];

/**
 * One sticky's place at three zooms, each with its mark.
 */
function Zooms(): ReactNode {
  return (
    <Scene>
      {PLACES.map((width) => (
        <Place key={width} width={width}>
          <Nui.PlaceMark label="Old budget, removed" />
        </Place>
      ))}
    </Scene>
  );
}

/**
 * A mark that leaves when the button is pressed.
 */
function Leaving(): ReactNode {
  const [leaving, setLeaving] = useState(false);
  return (
    <Scene>
      <span>
        <Nui.Button onClick={() => setLeaving(true)}>Next change</Nui.Button>
      </span>
      <Place width={200}>
        <Nui.PlaceMark label="Travel plan, moved from here" leaving={leaving} />
      </Place>
    </Scene>
  );
}

/**
 * A mark between two buttons.
 */
function Between(): ReactNode {
  return (
    <Scene>
      <span>
        <Nui.Button>Last change</Nui.Button>
      </span>
      <Place width={200}>
        <Nui.PlaceMark label="Old budget, removed" />
      </Place>
      <span>
        <Nui.Button>Next change</Nui.Button>
      </span>
    </Scene>
  );
}

/**
 * The scenes, by the name a story asks for them under.
 */
const SCENES: Readonly<Record<MarkArgs["scene"], () => ReactNode>> = {
  zooms: Zooms,
  leaving: Leaving,
  between: Between,
};

const meta: StoryMeta<MarkArgs> = {
  title: "Kit/Place mark",
  render: ({ scene }) => {
    const Drawn = SCENES[scene];
    return <Drawn />;
  },
  args: { scene: "zooms" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The scenario of the same name, at three zooms: a dashed outline on the edge of the whole place,
 * named, its line as wide at each.
 */
export const RemovedPlace: Story<MarkArgs> = {
  name: "The place of a removed block is marked",
  args: { scene: "zooms" },
  play: async ({ canvasElement }: Play) => {
    await withReducedMotion(async () => {
      const marks = marksIn(canvasElement);
      expectSameList(
        marks.map((mark) => mark.getAttribute("aria-label")),
        PLACES.map(() => "Old budget, removed"),
        "the marks' names",
      );
      for (const [index, mark] of marks.entries()) {
        const style = getComputedStyle(mark);
        const at = `at ${PLACES[index]} px`;
        expectEqual(style.borderTopStyle, "dashed", `the outline ${at}`);
        expectEqual(style.borderTopWidth, "2px", `the line's width ${at}`);
        expectEqual(mark.offsetWidth, PLACES[index], `the outline's width ${at}`);
        expectEqual(mark.offsetHeight, mark.parentElement?.offsetHeight, `its height ${at}`);
        await waitUntil(() => getComputedStyle(mark).opacity === "1", `the outline shown ${at}`);
      }
    });
  },
};

/**
 * It is shown whole, and fades to nothing when told to leave, staying in its place meanwhile.
 */
export const States: Story<MarkArgs> = {
  name: "Shows, then fades out",
  // It ends with the mark faded out, so there is nothing to picture.
  tags: ["unsteady-picture"],
  args: { scene: "leaving" },
  play: async ({ canvasElement }: Play) => {
    const mark = expectDefined(marksIn(canvasElement)[0], "the mark");
    await waitUntil(() => getComputedStyle(mark).opacity === "1", "the mark shown");
    const place = mark.getBoundingClientRect();
    expectDefined(canvasElement.querySelector("button") ?? undefined, "the button").click();
    await waitUntil(() => getComputedStyle(mark).opacity === "0", "the mark faded out");
    const left = mark.getBoundingClientRect();
    expectEqual(left.x, place.x, "where it fades");
    expectEqual(left.width, place.width, "how wide it fades");
  },
};

/**
 * The keyboard goes from the button before the mark to the button after it, and the pointer goes
 * through it to what is under it.
 */
export const Keyboard: Story<MarkArgs> = {
  name: "Takes neither the keyboard nor the pointer",
  args: { scene: "between" },
  play: async ({ canvasElement }: Play) => {
    await waitUntil(() => marksIn(canvasElement).length === 1, "the mark");
    const mark = expectDefined(marksIn(canvasElement)[0], "the mark");
    const buttons = [...canvasElement.querySelectorAll("button")];
    const first = expectDefined(buttons[0], "the button before the mark");
    first.focus();
    press("Tab");
    mark.focus();
    expectEqual(document.activeElement, first, "the part with the keyboard");
    expectSameList(
      [...canvasElement.querySelectorAll<HTMLElement>("*")].filter((part) => part.tabIndex >= 0),
      buttons,
      "the stops of the Tab key",
    );
    const box = mark.getBoundingClientRect();
    const under = document.elementFromPoint(box.x + box.width / 2, box.y + 1);
    expectTrue(under !== null && under !== mark, "the pointer over what is under the mark");
    first.blur();
  },
};

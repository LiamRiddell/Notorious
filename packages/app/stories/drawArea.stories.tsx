/**
 * @module
 * Draw an area in the Export dialog (#1735, design specification 4.20.2), in both themes: the
 * overlay with nothing drawn, an area drawn by a drag on the dimmed board, the area moved and
 * resized from the keyboard, Escape keeping the area drawn, Tab reaching the handles and the
 * island, and reduced motion. Each play drives the real buttons, the pointer and the keyboard, with
 * the dialog, the overlay, the board's chrome and the camera as the board draws them.
 */
import { type ReactNode, useEffect } from "react";
import { accent } from "@notorious/i18n";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import { waitUntil } from "../../../storybook/harness/editSteps.ts";
import { animationFrames, pointerStep, pressKey } from "../../../storybook/harness/gestures.ts";
import { withReducedMotion } from "../../../storybook/harness/storyMotion.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import { abandonDrawArea, beginDrawArea } from "../src/drawAreaSession.ts";
import { DrawAreaMode } from "../src/drawAreaMode.tsx";
import { ExportDialog } from "../src/exportDialog.tsx";
import { ENGLISH } from "../src/messages/english.ts";
import { SaveChooserContext } from "../src/folderField.tsx";
import { useBoardStore } from "../src/store/boardStore.ts";

/**
 * What a story starts from: the dialog, which the person steps out of with Draw an area, or the
 * overlay alone.
 */
interface DrawAreaArgs {
  readonly start: "dialog" | "overlay";
}

const DOCUMENTS = "C:\\Users\\Sam\\Documents";
const WHOLE_BOARD = { x: 0, y: 0, w: 1_104, h: 564 };

/**
 * A few blocks on the board, so the dim has something to dim.
 */
function FakeBoard(): ReactNode {
  const blocks = [
    { left: 80, top: 80, width: 220, height: 140 },
    { left: 360, top: 120, width: 240, height: 160 },
    { left: 200, top: 320, width: 280, height: 120 },
  ];
  return (
    <>
      {blocks.map((block) => (
        <div
          key={block.left}
          className="absolute rounded-[var(--radius-lg)] border bg-card"
          style={block}
        />
      ))}
    </>
  );
}

/**
 * A stand in for the board's floating chrome, which is not drawn while the chrome is hidden.
 */
function FakeChrome(): ReactNode {
  const hidden = useBoardStore((state) => state.chromeHidden);
  return hidden ? null : (
    <div
      data-fake-chrome=""
      className="nui-float absolute top-[var(--chrome-inset)] right-[var(--chrome-inset)] p-[var(--space-2)] text-small"
    >
      Chrome
    </div>
  );
}

/**
 * The board's page: the canvas the overlay covers, the camera at 100%, and, for the dialog, the
 * Export dialog that draws its area through the board's own session.
 */
function Harness(props: DrawAreaArgs): ReactNode {
  useEffect(() => {
    useBoardStore.getState().setCamera({ x: 0, y: 0, zoom: 1 });
    useBoardStore.getState().setChromeHidden(false);
    if (props.start === "overlay") void beginDrawArea(null);
    return () => {
      abandonDrawArea();
      useBoardStore.getState().setChromeHidden(false);
    };
  }, [props.start]);
  return (
    <div className="nui-app nui-root h-screen bg-background">
      <div className="nui-canvas relative h-screen overflow-hidden" data-story-board="">
        <FakeBoard />
        <FakeChrome />
        <DrawAreaMode />
      </div>
      {props.start !== "dialog"
        ? null
        : (
          <SaveChooserContext.Provider value={() => Promise.resolve(null)}>
            <ExportDialog
              name="Trip budget"
              folder={DOCUMENTS}
              oneFile
              initialFormat="png"
              picture={{ selected: 0, bounds: () => WHOLE_BOARD, draw: beginDrawArea }}
              onExport={() => new Promise(() => {})}
              onDone={() => {}}
              onClose={() => {}}
            />
          </SaveChooserContext.Provider>
        )}
    </div>
  );
}

const meta: StoryMeta<DrawAreaArgs> = {
  title: "App/Draw an area",
  render: (args) => <Harness {...args} />,
  args: { start: "dialog" },
  parameters: { layout: "fullscreen" },
};

export default meta;

/**
 * The button on the page whose text is `label`, once it has arrived.
 */
async function buttonNamed(page: Document, label: string): Promise<HTMLButtonElement> {
  let found: HTMLButtonElement | undefined;
  await waitUntil(() => {
    found = [...page.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
      button.textContent?.trim() === label
    );
    return found !== undefined;
  }, `the ${label} button`);
  if (found === undefined) throw new Error(`no ${label} button`);
  return found;
}

/**
 * The overlay's root, once it is on the page.
 */
async function overlayOf(page: Document): Promise<HTMLElement> {
  await waitUntil(() => page.querySelector("[data-draw-area]") !== null, "the overlay");
  const root = page.querySelector<HTMLElement>("[data-draw-area]");
  if (root === null) throw new Error("no overlay");
  return root;
}

/**
 * Steps out of the dialog into Draw an area, as a person presses its button.
 */
async function stepAside(page: Document, label = "Draw an area"): Promise<HTMLElement> {
  (await buttonNamed(page, label)).click();
  await waitUntil(() => page.querySelector("[role='dialog']") === null, "the dialog steps aside");
  return await overlayOf(page);
}

/**
 * Draws a rectangle by dragging the pointer across the dimmed board.
 */
async function dragArea(
  root: HTMLElement,
  from: { x: number; y: number },
  to: { x: number; y: number },
): Promise<void> {
  pointerStep(root, "pointerdown", from);
  pointerStep(root, "pointermove", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
  pointerStep(root, "pointermove", to);
  pointerStep(root, "pointerup", to);
  await animationFrames(2);
}

/**
 * The size the pill tells, or an empty text while there is none.
 */
function pillOf(page: Document): string {
  return page.querySelector("[data-draw-size]")?.textContent ?? "";
}

/**
 * Whether the floating chrome is on the page.
 */
function chromeShown(page: Document): boolean {
  return page.querySelector("[data-fake-chrome]") !== null;
}

/**
 * Whether the dialog is back, its panel and its choices drawn.
 */
async function dialogBack(page: Document): Promise<void> {
  await waitUntil(() => page.querySelector("[role='dialog']") !== null, "the dialog returns");
  await waitUntil(() => page.querySelector("[data-draw-area]") === null, "the overlay leaves");
}

/**
 * The segment of the Area control named `label`, or undefined.
 */
function areaSegment(page: Document, label: string): HTMLElement | undefined {
  return [...page.querySelectorAll<HTMLElement>("[role='radio']")].find((one) =>
    one.textContent?.trim() === label
  );
}

export const IdleOverlay: Story<DrawAreaArgs> = {
  name: "With nothing drawn the board dims, the chrome goes and a hint says how to draw",
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await overlayOf(page);
    expectTrue(!chromeShown(page), "the floating chrome is hidden");
    expectTrue(page.querySelector("[data-draw-hint]") !== null, "the hint says how to draw");
    expectEqual(page.querySelectorAll("[data-draw-handle]").length, 0, "no handle without an area");
    const scrim = page.querySelector<HTMLElement>("[data-draw-scrim]");
    await waitUntil(
      () => scrim?.style.opacity === "1",
      "the board dims, its tokens at full strength",
    );
    // The story ends with the overlay up, so its picture is the overlay; Escape is played in
    // "Escape returns to the dialog" below.
  },
};

export const DrawnByDragging: Story<DrawAreaArgs> = {
  name:
    "A drag on the dimmed board draws the area, its size is in the pill, Enter brings the dialog back with it",
  args: { start: "dialog" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const root = await stepAside(page);
    expectTrue(!chromeShown(page), "the chrome is hidden while drawing");
    await dragArea(root, { x: 200, y: 150 }, { x: 520, y: 350 });
    await waitUntil(() => pillOf(page) === "320 × 200", "the size pill reads 320 × 200");
    expectEqual(page.querySelectorAll("[data-draw-bracket]").length, 4, "four brackets");
    expectEqual(page.querySelectorAll("[data-draw-handle]").length, 8, "eight handles");
    expectEqual(
      page.querySelector("[data-draw-handle]")?.getAttribute("aria-hidden"),
      "true",
      "handles are for the pointer and hidden from a screen reader",
    );
    expectTrue(page.querySelector("[data-draw-island]") !== null, "the island is at the foot");
    // A drag from the other corner, right to left and upward, draws the same shape.
    await dragArea(root, { x: 900, y: 500 }, { x: 700, y: 400 });
    await waitUntil(() => pillOf(page) === "200 × 100", "a reversed drag draws an area too");
    // Ends with the area drawn on the dimmed board, so the picture is the overlay with its handles.
  },
};

export const EnterBringsTheDialogBack: Story<DrawAreaArgs> = {
  name:
    "Enter returns to the dialog with the area chosen, the keyboard on Draw again, the chrome back",
  args: { start: "dialog" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const root = await stepAside(page);
    await dragArea(root, { x: 700, y: 400 }, { x: 900, y: 500 });
    await waitUntil(() => pillOf(page) === "200 × 100", "an area of 200 × 100 is drawn");
    await pressKey("Enter");
    await dialogBack(page);
    await waitUntil(
      () => page.activeElement?.textContent?.trim() === "Draw again",
      "focus returns to the Draw again button",
    );
    expectTrue(chromeShown(page), "the chrome is back with the dialog");
    expectEqual(
      areaSegment(page, "Drawn area")?.getAttribute("aria-checked"),
      "true",
      "the dialog returns with the drawn area chosen",
    );
    expectTrue(
      (page.body.textContent ?? "").includes("200 by 100 pixels at 100%"),
      "the dialog tells the area's size",
    );
  },
};

export const ResizedByKeyboard: Story<DrawAreaArgs> = {
  name:
    "Arrows move the area one dot and Shift and an arrow resize it; Tab reaches the handles and the island",
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const root = await overlayOf(page);
    // With nothing drawn the first arrow makes the default area in the middle of the view.
    await pressKey("ArrowRight");
    await waitUntil(() => pillOf(page) === "320 × 200", "an arrow makes a 320 × 200 area");
    await pressKey("ArrowRight", { shiftKey: true });
    await waitUntil(() => pillOf(page) === "340 × 200", "Shift and Right widen it one dot");
    await pressKey("ArrowDown", { shiftKey: true });
    await waitUntil(() => pillOf(page) === "340 × 220", "Shift and Down heighten it one dot");
    await pressKey("ArrowLeft", { shiftKey: true });
    await pressKey("ArrowUp");
    await waitUntil(() => pillOf(page) === "320 × 220", "Shift and Left narrow it, Up only moves");
    // One stop on the area, then Back and Export, and Tab wraps at the end. The handles are for
    // the pointer: hidden from a screen reader and no stop.
    const stops = [...root.querySelectorAll<HTMLElement>("[data-draw-stop], button")];
    expectEqual(stops.length, 3, "the area, Back and Export are the tab stops");
    expectEqual(
      root.querySelectorAll("button[data-draw-handle], [data-draw-handle][tabindex]").length,
      0,
      "no handle is a button or a stop",
    );
    expectEqual(
      stops[0]?.getAttribute("aria-label"),
      "Area, 320 by 220",
      "the area's stop is named with its size",
    );
    stops[0]?.focus();
    expectEqual(page.activeElement, stops[0], "the area's stop takes the keyboard");
    const help = page.getElementById(stops[0]?.getAttribute("aria-describedby") ?? "");
    expectTrue(
      (help?.textContent ?? "").includes("move the whole area"),
      "the keys are described: the arrows move the whole area",
    );
    // An arrow on the focused stop moves the whole area, never only a handle.
    const corner = () => page.querySelector<HTMLElement>("[data-draw-handle='se']")?.style.left;
    const before = corner();
    await pressKey("ArrowRight");
    await waitUntil(() => corner() !== before, "the arrow moved the area");
    expectEqual(pillOf(page), "320 × 220", "moving does not change the size");
    expectEqual(
      page.querySelector("[data-draw-announcement]")?.getAttribute("role"),
      "status",
      "the size is told from the live region",
    );
    expectEqual(
      page.querySelector("[data-draw-size]")?.getAttribute("aria-hidden"),
      "true",
      "the pill that follows every frame is hidden from a screen reader",
    );
    const last = stops.at(-1);
    last?.focus();
    last?.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
    );
    expectEqual(page.activeElement, stops[0], "Tab from the last stop goes to the first");
    // Ends with the keyboard on the area's stop and the area drawn, for the picture.
  },
};

export const EscapeKeepsTheArea: Story<DrawAreaArgs> = {
  name: "Escape returns to the dialog with the area kept, and with none drawn leaves no area",
  args: { start: "dialog" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    // Nothing drawn: Escape returns to the dialog with no area to choose.
    let root = await stepAside(page);
    await pressKey("Escape");
    await dialogBack(page);
    expectTrue(chromeShown(page), "the chrome is back");
    expectTrue(areaSegment(page, "Drawn area") === undefined, "no area was drawn, none is chosen");
    await waitUntil(
      () => page.activeElement?.textContent?.trim() === "Draw an area",
      "focus returns to the Draw an area button",
    );
    // An area drawn, then Escape: the dialog has it.
    root = await stepAside(page);
    await dragArea(root, { x: 200, y: 150 }, { x: 440, y: 290 });
    await waitUntil(() => pillOf(page) === "240 × 140", "an area of 240 × 140 is drawn");
    await pressKey("Escape");
    await dialogBack(page);
    expectEqual(
      areaSegment(page, "Drawn area")?.getAttribute("aria-checked"),
      "true",
      "Escape kept the area drawn so far",
    );
    // The keyboard is back on the button that was pressed, now Draw again.
    await waitUntil(
      () => page.activeElement?.textContent?.trim() === "Draw again",
      "focus returns to the Draw again button",
    );
    // Again with the previous area shown and nothing changed: it is kept as it was.
    root = await stepAside(page, "Draw again");
    await waitUntil(() => pillOf(page) === "240 × 140", "the previous area is shown");
    await pressKey("Escape");
    await dialogBack(page);
    expectTrue(
      (page.body.textContent ?? "").includes("240 by 140 pixels at 100%"),
      "the previous area is still the one chosen",
    );
    // Rapid presses end it once.
    root = await stepAside(page, "Draw again");
    await pressKey("Escape");
    await pressKey("Escape");
    await pressKey("Enter");
    await dialogBack(page);
    expectEqual(page.querySelectorAll("[role='dialog']").length, 1, "one dialog, not two");
  },
};

export const ReducedMotion: Story<DrawAreaArgs> = {
  name: "With reduced motion the dim and the parts are there at once and a handle does not grow",
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await withReducedMotion(async () => {
      // A session that begins while motion is reduced is drawn at once, with no fade to wait for.
      abandonDrawArea();
      await waitUntil(
        () => page.querySelector("[data-draw-area]") === null,
        "the first overlay goes",
      );
      void beginDrawArea(null);
      const root = await overlayOf(page);
      await dragArea(root, { x: 200, y: 150 }, { x: 520, y: 350 });
      const scrim = page.querySelector<HTMLElement>("[data-draw-scrim]");
      expectEqual(scrim?.style.opacity, "1", "the dim is at full strength with no fade");
      expectEqual(scrim?.getAnimations().length, 0, "no animation runs for less motion");
      const handle = page.querySelector<HTMLElement>("[data-draw-handle='se']");
      const before = handle?.offsetWidth ?? 0;
      pointerStep(root, "pointermove", { x: 520, y: 350 });
      await animationFrames(3);
      expectEqual(handle?.offsetWidth, before, "the handle keeps its size under the pointer");
      await pressKey("Escape");
      await waitUntil(
        () => page.querySelector("[data-draw-area]") === null,
        "the overlay goes at once",
      );
      // Ends with an area drawn again on the dimmed board, so the picture is the overlay.
      void beginDrawArea({ x: 200, y: 150, w: 320, h: 200 });
      await overlayOf(page);
    });
  },
};

/**
 * Draws the default area with an arrow, and answers the overlay's root.
 */
async function drawnByArrow(page: Document): Promise<HTMLElement> {
  const root = await overlayOf(page);
  await pressKey("ArrowRight");
  await waitUntil(() => pillOf(page) === "320 × 200", "an arrow makes a 320 × 200 area");
  return root;
}

/**
 * Draws the default area with an arrow and waits for the area's stop, whatever the language's
 * digits make of the pill's size.
 */
async function drawnInAnyLanguage(page: Document): Promise<void> {
  await overlayOf(page);
  await pressKey("ArrowRight");
  await waitUntil(() => page.querySelector("[data-draw-stop]") !== null, "the area is drawn");
}

/**
 * The middle of a handle on screen.
 */
function middleOf(page: Document, handle: string): { x: number; y: number } {
  const box = page.querySelector<HTMLElement>(`[data-draw-handle='${handle}']`)
    ?.getBoundingClientRect();
  if (box === undefined) throw new Error(`no ${handle} handle`);
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

export const HandleHover: Story<DrawAreaArgs> = {
  name: "A handle under the pointer grows to the hover size and takes the selection edge",
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const root = await drawnByArrow(page);
    const handle = page.querySelector<HTMLElement>("[data-draw-handle='se']");
    const rest = handle?.offsetWidth ?? 0;
    pointerStep(root, "pointermove", middleOf(page, "se"));
    await waitUntil(() => (handle?.offsetWidth ?? 0) > rest, "the handle grows under the pointer");
  },
};

export const HandlePressed: Story<DrawAreaArgs> = {
  name: "A handle held down fills selection-soft and keeps the hover size",
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const root = await drawnByArrow(page);
    const at = middleOf(page, "se");
    pointerStep(root, "pointerdown", at);
    await animationFrames(3);
    const handle = page.querySelector<HTMLElement>("[data-draw-handle='se']");
    expectTrue(
      (handle?.style.background ?? "").includes("selection-soft"),
      "the pressed handle fills selection-soft",
    );
    // Ends held down, for the picture; the overlay's end lets the drag go.
  },
};

export const DragInFlight: Story<DrawAreaArgs> = {
  name: "A drag in flight: the pill follows the pointer and the handle stays pressed",
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const root = await overlayOf(page);
    pointerStep(root, "pointerdown", { x: 300, y: 200 });
    pointerStep(root, "pointermove", { x: 420, y: 260 });
    pointerStep(root, "pointermove", { x: 560, y: 340 });
    await waitUntil(() => pillOf(page) === "260 × 140", "the pill follows the pointer mid drag");
    expectEqual(
      page.querySelector("[data-draw-announcement]")?.textContent,
      "",
      "a screen reader hears nothing until the pointer is let go",
    );
    // Ends mid drag, for the picture; the overlay's end lets the drag go.
  },
};

export const FocusVisibleStop: Story<DrawAreaArgs> = {
  name: "Tab puts the kit's focus ring on the whole area, named with its size and its keys",
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    const root = await drawnByArrow(page);
    // A key press makes the focus a keyboard's, so the ring shows.
    await pressKey("Shift");
    const stop = root.querySelector<HTMLElement>("[data-draw-stop]");
    stop?.focus();
    expectEqual(page.activeElement, stop, "the area's stop has the keyboard");
    expectTrue(stop?.matches(":focus-visible") === true, "the focus ring is shown");
    expectEqual(stop?.getAttribute("aria-label"), "Area, 320 by 200", "named with its size");
  },
};

export const EnterNeedsAnArea: Story<DrawAreaArgs> = {
  name: "Enter with no area drawn asks for one, in sight and aloud, and stays open",
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await overlayOf(page);
    await pressKey("Enter");
    await waitUntil(
      () => page.querySelector("[data-draw-needed]") !== null,
      "the hint asks for an area",
    );
    expectEqual(
      page.querySelector("[data-draw-announcement]")?.textContent,
      "Draw an area first, then press Enter.",
      "the live region says it",
    );
    expectTrue(page.querySelector("[data-draw-area]") !== null, "the overlay stays open");
  },
};

/**
 * A story of the overlay in a pseudo-language: the words follow it, the page writes in its
 * direction, and the area still draws with an arrow.
 */
function inLanguage(language: "en-XA" | "ar-XB"): Story<DrawAreaArgs> {
  return {
    name: language === "en-XA"
      ? "In the accented, longer pseudo-language the island and the hint hold"
      : "In the mirrored pseudo-language the overlay is written right to left",
    args: { start: "overlay" },
    globals: { language },
    play: async (context: PlayContext<DrawAreaArgs>) => {
      const page = context.canvasElement.ownerDocument;
      await drawnInAnyLanguage(page);
      const back = accent(ENGLISH["exportDialog.draw.back"]);
      await waitUntil(() => (page.body.textContent ?? "").includes(back), "the words follow");
      expectEqual(
        page.documentElement.dir,
        language === "ar-XB" ? "rtl" : "ltr",
        "the page's direction",
      );
    },
  };
}

export const AccentedAndLonger = inLanguage("en-XA");
export const ForcedColors: Story<DrawAreaArgs> = {
  name: "In Windows high contrast the dim's shadow is gone and the area keeps an outline",
  tags: ["forced-colors"],
  args: { start: "overlay" },
  play: async (context: PlayContext<DrawAreaArgs>) => {
    const page = context.canvasElement.ownerDocument;
    await drawnInAnyLanguage(page);
    const rules = [...page.querySelectorAll("style")].map((style) => style.textContent ?? "");
    expectTrue(
      rules.some((text) =>
        text.includes("forced-colors: active") && text.includes(".nui-area-dim") &&
        text.includes("outline: var(--stroke-emphasis) solid CanvasText")
      ),
      "the forced color rule that outlines the area is on the page",
    );
  },
};

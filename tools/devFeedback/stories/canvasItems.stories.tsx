/// <reference lib="dom" />
/**
 * @module
 * The dev feedback overlay's threads on items the canvas draws (docs/architecture/dev-feedback.md,
 * Canvas items): the thread's chip names the item by its kind and words, its pin sits at the item's
 * corner as the board reports it, and a pin whose item was deleted since is dashed and says so. A
 * stand-in board answers the overlay's inspection event from a short list of blocks. The overlay
 * draws only with the page's kit tokens, so each story runs in both themes.
 */
import { useEffect } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { FeedbackView } from "../schema.ts";
import type { FeedbackTransport } from "../overlay/client.ts";
import { BOARD_INSPECT_EVENT } from "../overlay/canvasItems.ts";
import { FeedbackOverlay } from "../overlay/ui.ts";
import { FEEDBACK_MARKER } from "../marker.ts";

/**
 * What a story is given: whether the board still holds the item the thread is about.
 */
interface CanvasArgs {
  readonly itemPresent: boolean;
}

const BOX = { x: 120, y: 140, width: 220, height: 120 };

/**
 * The thread's item: a sticky note on the canvas, as a comment captured it.
 */
function thread(): FeedbackView {
  return {
    id: "fb-000001-abcdef",
    number: 1,
    status: "open",
    generation: 0,
    receivedAt: "2026-12-06T10:00:00.000Z",
    kind: "comment",
    text: "Make this note yellow",
    eventCount: 0,
    history: [],
    capture: {
      comment: "Make this note yellow",
      capturedAt: "2026-12-06T10:00:00.000Z",
      page: { url: "/", title: "Notorious", screen: "board" },
      theme: "light",
      viewport: { width: 1200, height: 900, pixelRatio: 1 },
      element: {
        selector: "main > div > canvas:nth-of-type(1)",
        tag: "canvas",
        name: "stickyNote Ship the dev builder",
        snippet: "Ship the dev builder",
        box: BOX,
        pointer: { x: 150, y: 160 },
        attributes: {},
      },
      item: {
        id: "bsticky000001",
        boardId: "board0000000001",
        type: "stickyNote",
        board: { x: 20, y: 40, width: 220, height: 120 },
        screen: BOX,
        zoom: 1,
        title: "",
        text: "Ship the dev builder",
        locked: false,
        collapsed: false,
      },
      styles: {},
    },
  };
}

/**
 * A transport that holds the one thread.
 */
const transport: FeedbackTransport = {
  change: () =>
    Promise.resolve({ ok: true, value: { state: "none", files: [], checks: "", running: false } }),
  conclude: () => Promise.resolve({ ok: true, value: null }),
  list: () => Promise.resolve({ ok: true, value: [thread()] }),
  submit: () => Promise.resolve({ ok: true, value: "fb-000002-abcdef" }),
  message: () => Promise.resolve({ ok: true, value: "fb-000003-abcdef" }),
  reply: (id) => Promise.resolve({ ok: true, value: id }),
  act: () => Promise.resolve({ ok: true, value: null }),
  listen: (_onSignal, onState) => {
    onState(true);
    return () => {};
  },
};

/**
 * A storage held in memory, so a story never reads or leaves the dock's remembered state.
 */
function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const held = new Map<string, string>();
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
}

/**
 * Draws a stand-in canvas with the sticky on it, answers the board's inspection event from it,
 * and mounts the overlay for the story's life.
 */
function CanvasDemo(args: CanvasArgs) {
  useEffect(() => {
    const answer = (event: Event): void => {
      if (!(event instanceof CustomEvent) || event.detail.answer !== null) return;
      if (!args.itemPresent || event.detail.id !== "bsticky000001") return;
      event.detail.answer = {
        id: "bsticky000001",
        boardId: "board0000000001",
        type: "stickyNote",
        board: { x: 20, y: 40, width: 220, height: 120 },
        screen: BOX,
        zoom: 1,
        visible: true,
        title: "",
        text: "Ship the dev builder",
        parent: null,
        locked: false,
        collapsed: false,
      };
    };
    document.addEventListener(BOARD_INSPECT_EVENT, answer);
    const overlay = new FeedbackOverlay({
      document,
      transport,
      session: memoryStorage(),
      local: memoryStorage(),
      reload: () => {},
    });
    overlay.start();
    return () => {
      overlay.stop();
      document.removeEventListener(BOARD_INSPECT_EVENT, answer);
    };
  }, [args]);
  return (
    <div className="relative h-72 p-6">
      <canvas
        aria-label="Stand-in board"
        className="absolute inset-0 h-full w-full"
        data-story-canvas
      />
      <div
        className="absolute rounded-md border border-border bg-card p-3 text-card-foreground"
        style={{ left: BOX.x, top: BOX.y, width: BOX.width, height: BOX.height }}
      >
        Ship the dev builder
      </div>
    </div>
  );
}

const meta: StoryMeta<CanvasArgs> = {
  title: "Tools/Dev feedback canvas items",
  render: (args) => <CanvasDemo key={JSON.stringify(args)} {...args} />,
  args: { itemPresent: true },
};

export default meta;

/**
 * The overlay's shadow root.
 */
function shadow(): ShadowRoot {
  const host = [...document.querySelectorAll(`#${FEEDBACK_MARKER}`)].at(-1);
  const root = host?.shadowRoot ?? null;
  expectTrue(root !== null, "the overlay is in the page");
  return root;
}

/**
 * Waits until `done` is true, polling for up to a second.
 */
async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; tries < 20 && !done(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * A thread on a sticky the canvas draws: the pin sits at the sticky's top start corner, and the
 * thread's chip names the item by its kind and words.
 */
export const ThreadOnACanvasItem: Story<CanvasArgs> = {
  name: "Thread on a canvas item",
  play: async () => {
    await until(() => document.getElementById(FEEDBACK_MARKER) !== null);
    await until(() => shadow().querySelector(".pin") !== null);
    const pin = shadow().querySelector<HTMLElement>(".pin");
    expectTrue(pin !== null, "the thread has a pin");
    expectTrue(pin.dataset["missing"] !== "true", "the item is on the board, so the pin is solid");
    const box = pin.getBoundingClientRect();
    expectTrue(Math.abs(box.x - (BOX.x - 8)) < 1.5, "the pin sits just before the item's corner");
    pin.click();
    await until(() => shadow().querySelector(".element-label") !== null);
    expectTrue(
      shadow().querySelector(".element-label")?.textContent?.includes("stickyNote Ship") === true,
      "the chip names the item by its kind and words",
    );
  },
};

/**
 * The same thread after the item was deleted: the pin is dashed at its saved place, and the thread
 * says the item is no longer on the page.
 */
export const DeletedCanvasItem: Story<CanvasArgs> = {
  name: "Canvas item deleted",
  args: { itemPresent: false },
  play: async () => {
    await until(() => document.getElementById(FEEDBACK_MARKER) !== null);
    await until(() => shadow().querySelector(".pin") !== null);
    const pin = shadow().querySelector<HTMLElement>(".pin");
    expectTrue(pin !== null, "the thread keeps its pin");
    expectTrue(pin.dataset["missing"] === "true", "the pin is dashed: the item is gone");
  },
};

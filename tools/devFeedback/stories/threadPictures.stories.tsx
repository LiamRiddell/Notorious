/// <reference lib="dom" />
/**
 * @module
 * The pictures in a dev feedback thread (docs/architecture/dev-feedback.md, Pictures in a thread):
 * a picked item's screenshot, a before and after side by side, and a picture the agent attached,
 * each in a box of its final size with a skeleton until it arrives, opening larger on press and
 * closing on Esc, all in the kit. A stand-in transport serves pictures drawn on the spot, so each story runs with no
 * server and in both themes, since the overlay draws only with the page's kit tokens.
 */
import { useEffect } from "react";
import { expectTrue } from "../../../storybook/harness/assertions.ts";
import type { Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";
import type { FeedbackImage } from "../images.ts";
import type { FeedbackView } from "../schema.ts";
import type { FeedbackTransport, Outcome } from "../overlay/client.ts";
import { FeedbackOverlay } from "../overlay/ui.ts";
import { FEEDBACK_MARKER } from "../marker.ts";

/**
 * What a story is given: how the pictures arrive.
 */
interface PictureArgs {
  readonly arrival: "loaded" | "waiting" | "unavailable";
}

const SIZES = [
  { id: "img-000001-aaaaaa", role: "picked", width: 320, height: 180 },
  { id: "img-000002-aaaaaa", role: "before", width: 320, height: 180 },
  { id: "img-000003-aaaaaa", role: "after", width: 320, height: 180 },
  { id: "img-000004-aaaaaa", role: "attached", width: 200, height: 300 },
] as const;

function images(): FeedbackImage[] {
  return SIZES.map((size, index) => ({
    ...size,
    alt: `${size.role} picture ${index + 1}`,
    mime: "image/png",
    bytes: 1_000,
    by: size.role === "attached" ? "agent" : "owner",
    at: "2026-12-06T10:00:00.000Z",
  }));
}

function thread(): FeedbackView {
  return {
    id: "fb-000001-abcdef",
    number: 1,
    status: "fixed",
    generation: 0,
    receivedAt: "2026-12-06T10:00:00.000Z",
    kind: "comment",
    text: "Make the title bigger",
    eventCount: 0,
    history: [],
    images: images(),
    capture: {
      comment: "Make the title bigger",
      capturedAt: "2026-12-06T10:00:00.000Z",
      page: { url: "/", title: "Notorious", screen: "board" },
      theme: "light",
      viewport: { width: 1200, height: 900, pixelRatio: 1 },
      element: {
        selector: "#story-target",
        tag: "h1",
        name: "Title",
        snippet: "Title",
        box: { x: 80, y: 60, width: 240, height: 40 },
        pointer: { x: 90, y: 70 },
        attributes: {},
      },
      styles: {},
    },
  };
}

/**
 * A picture drawn on the spot, so the story needs no file: a block of the kit's colors with a label.
 */
function drawn(width: number, height: number, label: string): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (context !== null) {
    context.fillStyle = "#6d7cff";
    context.fillRect(0, 0, width, height);
    context.fillStyle = "#ffffff";
    context.font = "20px sans-serif";
    context.fillText(label, 16, 36);
  }
  return new Promise((resolve) =>
    canvas.toBlob((blob) => resolve(blob ?? new Blob()), "image/png")
  );
}

function transportFor(arrival: PictureArgs["arrival"]): FeedbackTransport {
  return {
    list: () => Promise.resolve({ ok: true, value: [thread()] }),
    submit: () => Promise.resolve({ ok: true, value: "fb-000002-abcdef" }),
    message: () => Promise.resolve({ ok: true, value: "fb-000003-abcdef" }),
    reply: (id) => Promise.resolve({ ok: true, value: id }),
    act: () => Promise.resolve({ ok: true, value: null }),
    change: () =>
      Promise.resolve({
        ok: true,
        value: { state: "none", files: [], checks: "", running: false },
      }),
    conclude: () => Promise.resolve({ ok: true, value: null }),
    listen: (_onSignal, onState) => {
      onState(true);
      return () => {};
    },
    loadPicture: async (_id, imageId): Promise<Outcome<Blob>> => {
      if (arrival === "waiting") return await new Promise<Outcome<Blob>>(() => {});
      if (arrival === "unavailable") return { ok: false, reason: "the server has no such picture" };
      const size = SIZES.find((candidate) => candidate.id === imageId) ?? SIZES[0];
      return { ok: true, value: await drawn(size.width, size.height, size.role) };
    },
  };
}

function memoryStorage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> {
  const held = new Map<string, string>();
  return {
    getItem: (key) => held.get(key) ?? null,
    setItem: (key, value) => void held.set(key, value),
    removeItem: (key) => void held.delete(key),
  };
}

function PicturesDemo(args: PictureArgs) {
  useEffect(() => {
    const overlay = new FeedbackOverlay({
      document,
      transport: transportFor(args.arrival),
      session: memoryStorage(),
      local: memoryStorage(),
      reload: () => {},
    });
    overlay.start();
    return () => overlay.stop();
  }, [args]);
  return (
    <div className="relative h-72 p-6">
      <h1
        id="story-target"
        className="absolute text-xl font-semibold"
        style={{ left: 80, top: 60 }}
      >
        Title
      </h1>
    </div>
  );
}

const meta: StoryMeta<PictureArgs> = {
  title: "Tools/Dev feedback thread pictures",
  render: (args) => <PicturesDemo key={JSON.stringify(args)} {...args} />,
  args: { arrival: "loaded" },
};

export default meta;

function shadow(): ShadowRoot {
  // The story's own overlay is the last one mounted, whatever an earlier render left behind.
  const host = [...document.querySelectorAll(`#${FEEDBACK_MARKER}`)].at(-1);
  const root = host?.shadowRoot ?? null;
  expectTrue(root !== null, "the overlay is in the page");
  return root;
}

async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; tries < 40 && !done(); tries++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Opens the dock and then the thread, and waits for its first picture box to be drawn.
 */
async function openThread(): Promise<void> {
  await until(() => document.getElementById(FEEDBACK_MARKER) !== null);
  shadow().querySelector<HTMLElement>(".handle button")?.click();
  await until(() => shadow().querySelector(".nui-list-row__hit") !== null);
  shadow().querySelector<HTMLElement>(".nui-list-row__hit")?.click();
  await until(() => shadow().querySelector(".shot") !== null);
}

/**
 * The thread with its four pictures: before and after side by side, the picked item and an
 * attached picture below, each loaded into its box.
 */
export const PicturesLoaded: Story<PictureArgs> = {
  name: "Pictures loaded",
  play: async () => {
    await openThread();
    await until(() => shadow().querySelectorAll(".shot[data-state=ready]").length === 4);
    expectTrue(shadow().querySelectorAll(".shot[data-state=ready]").length === 4, "all four load");
    expectTrue(shadow().querySelector(".shots.pair") !== null, "before and after sit together");
    const alt = shadow().querySelector("img")?.alt ?? "";
    expectTrue(alt.includes("picture"), "each picture carries its words as alt text");
  },
};

/**
 * Pressing a picture opens it larger in the kit's dialog; Esc closes it and gives focus back, and
 * the thread stays open.
 */
export const OpenLargerAndClose: Story<PictureArgs> = {
  name: "Open larger and close",
  play: async () => {
    await openThread();
    await until(() => shadow().querySelector(".shot[data-state=ready]") !== null);
    shadow().querySelector<HTMLElement>(".shot[data-state=ready] .shot-open")?.click();
    await until(() => shadow().querySelector("[role=dialog]") !== null);
    const dialog = shadow().querySelector<HTMLElement>("[role=dialog]");
    expectTrue(dialog !== null, "it opens");
    expectTrue(
      shadow().querySelector(".picture-large")?.getAttribute("alt")?.includes("picture") === true,
      "the larger picture keeps its alt text",
    );
    // A real Escape from inside the dialog, which the overlay hears first and hands the kit.
    dialog.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }),
    );
    await until(() => shadow().querySelector("[role=dialog]") === null);
    expectTrue(shadow().querySelector("[role=dialog]") === null, "Esc closes it");
    expectTrue(shadow().querySelector(".shot") !== null, "the thread is still open");
  },
};

/**
 * While pictures are on their way each box is already its final size, with a skeleton in it.
 */
export const PicturesWaiting: Story<PictureArgs> = {
  name: "Pictures waiting",
  args: { arrival: "waiting" },
  play: async () => {
    await openThread();
    const shot = shadow().querySelector<HTMLElement>(".shot-open");
    expectTrue(shot !== null, "the first box is there");
    const box = shot.getBoundingClientRect();
    expectTrue(box.width > 40 && box.height > 40, "it holds its final size before the picture");
    expectTrue(shadow().querySelector(".shot[data-state=waiting]") !== null, "it is waiting");
  },
};

/**
 * A picture the server cannot give says so in its own box, with the same size.
 */
export const PictureUnavailable: Story<PictureArgs> = {
  name: "Picture unavailable",
  args: { arrival: "unavailable" },
  play: async () => {
    await openThread();
    await until(() => shadow().querySelector(".shot[data-state=failed]") !== null);
    expectTrue(shadow().querySelector(".shot[data-state=failed]") !== null, "it says so in place");
  },
};

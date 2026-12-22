/**
 * @module
 * The media panel (`src/kitMediaPanel.ts`) in light and dark: a square holding a picture sharp
 * and centered, over a copy of the same picture scaled up to fill the square and veiled with
 * the canvas color. The play checks that the panel is square, that the backdrop covers the
 * whole panel, that the picture sits inside with the panel's padding on every side, and that
 * a wide picture and a tall one both fit. Story files import only their own package and the
 * harness (ADR-0020).
 */
import type { ReactNode } from "react";
import { expectEqual, expectTrue } from "../../../storybook/harness/assertions.ts";
import type { PlayContext, Story, StoryMeta } from "../../../storybook/harness/storyTypes.ts";

type PanelArgs = Record<string, never>;

/**
 * A small picture of colored blocks, as a data address, in the shape the story asks for.
 */
function blocks(width: number, height: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<rect width="${width}" height="${height}" fill="#fff4a8"/>` +
    `<rect x="${width * 0.1}" y="${height * 0.2}" width="${width * 0.3}" height="${
      height * 0.5
    }" fill="#a8d0ff"/>` +
    `<rect x="${width * 0.55}" y="${height * 0.3}" width="${width * 0.3}" height="${
      height * 0.4
    }" fill="#ffb8d6"/>` +
    "</svg>";
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * One panel: the backdrop, then a picture of the given shape.
 */
function Panel(
  props: {
    readonly name: string;
    readonly width: number;
    readonly height: number;
    readonly variant?: "fill" | "plain";
  },
) {
  const modifier = props.variant === undefined ? "" : ` nui-media-panel--${props.variant}`;
  return (
    <div className={`nui-media-panel${modifier}`} data-panel={props.name}>
      <img
        className="nui-media-panel__backdrop"
        src={blocks(16, 16)}
        alt=""
        aria-hidden="true"
      />
      <picture className="nui-media-panel__media">
        <img
          src={blocks(props.width, props.height)}
          width={props.width}
          height={props.height}
          alt={`A ${props.name} picture`}
        />
      </picture>
    </div>
  );
}

/**
 * A wide picture, a tall one and a small one, each in its own panel.
 */
function Panels(): ReactNode {
  return (
    <section
      className="nui-app nui-root"
      aria-label="Media panels"
      style={{ minHeight: "100vh", padding: 32, display: "flex", gap: 24, flexWrap: "wrap" }}
    >
      <Panel name="wide" width={900} height={500} />
      <Panel name="tall" width={300} height={800} />
      <Panel name="small" width={160} height={90} />
      <Panel name="filled" variant="fill" width={300} height={800} />
      <Panel name="plain" variant="plain" width={900} height={500} />
    </section>
  );
}

const meta: StoryMeta<PanelArgs> = {
  title: "Kit/Media panel",
  render: () => <Panels />,
  args: {},
  parameters: { layout: "fullscreen" },
};
export default meta;

/**
 * The panels are square and the pictures fit inside them with even padding.
 */
export const Fitted: Story<PanelArgs> = {
  name: "Square, backdrop and fitted picture",
  play: (context: PlayContext<PanelArgs>) => {
    const root = context.canvasElement;
    for (const name of ["wide", "tall", "small"]) {
      const panel = root.querySelector<HTMLElement>(`[data-panel="${name}"]`);
      const media = panel?.querySelector<HTMLElement>(".nui-media-panel__media");
      const backdrop = panel?.querySelector<HTMLElement>(".nui-media-panel__backdrop");
      expectTrue(panel !== null && media !== null && backdrop !== null, `the ${name} panel`);
      if (!panel || !media || !backdrop) continue;
      const box = panel.getBoundingClientRect();
      const inner = media.getBoundingClientRect();
      const cover = backdrop.getBoundingClientRect();
      expectEqual(Math.round(box.width), Math.round(box.height), `${name} is square`);
      expectEqual(Math.round(cover.width), Math.round(box.width), `${name}'s backdrop width`);
      expectEqual(Math.round(cover.height), Math.round(box.height), `${name}'s backdrop height`);
      expectTrue(inner.left >= box.left && inner.right <= box.right, `${name} fits across`);
      expectTrue(inner.top >= box.top && inner.bottom <= box.bottom, `${name} fits down`);
      expectEqual(
        Math.round(inner.left - box.left),
        Math.round(box.right - inner.right),
        `${name} is centered across`,
      );
    }
    return Promise.resolve();
  },
};

/**
 * The fill panel is square and its picture covers all of it; the plain panel keeps its picture's
 * proportions and shows no backdrop.
 */
export const Modifiers: Story<PanelArgs> = {
  name: "Fill and plain",
  play: (context: PlayContext<PanelArgs>) => {
    const root = context.canvasElement;
    const filled = root.querySelector<HTMLElement>('[data-panel="filled"]');
    const plain = root.querySelector<HTMLElement>('[data-panel="plain"]');
    const filledMedia = filled?.querySelector<HTMLElement>(".nui-media-panel__media");
    const plainMedia = plain?.querySelector<HTMLElement>(".nui-media-panel__media");
    expectTrue(
      filled !== null && plain !== null && filledMedia !== null && plainMedia !== null,
      "both panels",
    );
    if (!filled || !plain || !filledMedia || !plainMedia) return Promise.resolve();
    const box = filled.getBoundingClientRect();
    const covered = filledMedia.getBoundingClientRect();
    expectEqual(Math.round(box.width), Math.round(box.height), "the fill panel is square");
    expectEqual(Math.round(covered.width), Math.round(box.width), "the picture covers across");
    expectEqual(Math.round(covered.height), Math.round(box.height), "the picture covers down");
    const shape = plain.getBoundingClientRect();
    expectTrue(shape.width > shape.height * 1.4, "the plain panel keeps a wide picture wide");
    expectEqual(
      getComputedStyle(plain.querySelector(".nui-media-panel__backdrop") ?? plain).display,
      "none",
      "the plain panel shows no backdrop",
    );
    return Promise.resolve();
  },
};

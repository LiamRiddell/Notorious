/// <reference lib="dom" />
/**
 * @module
 * The link card shown as an embed (#182, ADR-0270): the app's own `LinkCardView` over a
 * stand-in canvas, a 16:9 still with the play glyph at its middle and the card's name at its foot,
 * with a thumbnail painted here and shown from a `data:` address, without one, with a script-shaped
 * title, at the smallest and a large size, and beside a card stored as an embed whose address is no
 * video, which is only a plain card. In whichever theme the story runs.
 */
import type { ReactNode } from "react";
import type { SceneBlock } from "@notorious/canvas";
import { embedCardHeight, NO_STYLE } from "@notorious/model/blocks";
import { LinkCardView } from "../../packages/app/src/blocks/linkCard/card.tsx";

/**
 * A 16:9 picture painted for the story, as a `data:` address.
 */
function thumbnail(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext("2d");
  if (context === null) return "";
  const gradient = context.createLinearGradient(0, 0, 320, 180);
  gradient.addColorStop(0, "#1e3a5f");
  gradient.addColorStop(1, "#f59e0b");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 320, 180);
  return canvas.toDataURL("image/png");
}

/**
 * A link card stored as an embed, `w` wide and 16:9, at `href` with `title`.
 */
function embed(id: string, w: number, href: string, title = ""): SceneBlock {
  return {
    id,
    kind: "linkCard",
    x: 0,
    y: 0,
    w,
    h: embedCardHeight(w),
    title,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: { linkView: "embed" },
    href,
  };
}

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

/**
 * Six cards: with a thumbnail, without one, with a script-shaped title, the smallest, a large one,
 * and a stored embed on an address that is no video.
 */
export function LinkCardEmbedStory(): ReactNode {
  const picture = thumbnail();
  return (
    <div
      className="flex flex-wrap items-start gap-6 bg-background p-6"
      style={{ width: 980 }}
      data-story-canvas=""
    >
      <LinkCardView
        block={embed("thumb", 320, VIDEO)}
        preview={{ title: "A talk about boards", picture }}
      />
      <LinkCardView
        block={embed("bare", 320, VIDEO, "Our kickoff")}
        preview={null}
      />
      <LinkCardView
        block={embed("script", 320, VIDEO)}
        preview={{ title: "<img src=x onerror=alert(1)>", picture }}
      />
      <LinkCardView block={embed("small", 160, VIDEO)} preview={null} />
      <LinkCardView
        block={embed("large", 480, "https://vimeo.com/76979871")}
        preview={{
          title: "A long title that cannot fit on one line of the card",
          picture,
        }}
      />
      <LinkCardView
        block={{ ...embed("page", 320, "https://example.com/plan"), h: 80 }}
        preview={null}
      />
      <LinkCardView
        block={{ ...embed("plain", 320, VIDEO), style: NO_STYLE, h: 80 }}
        preview={null}
      />
    </div>
  );
}

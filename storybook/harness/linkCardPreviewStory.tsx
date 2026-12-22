/// <reference lib="dom" />
/**
 * @module
 * The link card of a video with its provider's title and thumbnail (#182, ADR-0268): the app's own
 * `LinkCardView` over a stand-in canvas, with a thumbnail painted here and shown from a `data:`
 * address (the page shows the core's checked bytes from a `blob:` address). Shown beside the
 * plain card, a card with a script-shaped title, a card with a title of its own, a card whose
 * picture is still being read (a skeleton in its final size) and a page's card with no picture,
 * laid out as the reference whiteboard's (fiveStars parity/linkCard.md), in whichever theme the
 * story runs.
 */
import type { ReactNode } from "react";
import type { SceneBlock } from "@notorious/canvas";
import { newLinkCardSize, NO_STYLE } from "@notorious/model/blocks";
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
  gradient.addColorStop(0, "#334155");
  gradient.addColorStop(1, "#f97316");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 320, 180);
  return canvas.toDataURL("image/png");
}

/**
 * A link card at `href` with `title`.
 */
function card(id: string, href: string, title = ""): SceneBlock {
  return {
    id,
    kind: "linkCard",
    x: 0,
    y: 0,
    ...newLinkCardSize(href),
    title,
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    locked: false,
    lockedBy: null,
    style: NO_STYLE,
    href,
  };
}

const VIDEO = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

/**
 * The cards: with a thumbnail and the provider's title, a script-shaped title, only the title, a
 * title of its own, nothing fetched (previews off), the picture still being read, and a page.
 */
export function LinkCardPreviewStory(): ReactNode {
  const picture = thumbnail();
  return (
    <div
      className="flex flex-wrap items-start gap-6 bg-background p-6"
      style={{ width: 1100 }}
      data-story-canvas=""
    >
      <LinkCardView
        block={card("with-thumbnail", VIDEO)}
        preview={{ title: "A talk about boards", picture }}
      />
      <LinkCardView
        block={card("script-shaped", VIDEO)}
        preview={{ title: "<img src=x onerror=alert(1)>", picture }}
      />
      <LinkCardView
        block={card("title-only", VIDEO)}
        preview={{ title: "A talk without a thumbnail", picture: null }}
      />
      <LinkCardView
        block={card("own-title", VIDEO, "Our kickoff")}
        preview={{ title: "A talk about boards", picture }}
      />
      <LinkCardView block={card("off", VIDEO)} preview={null} />
      <LinkCardView block={card("loading", VIDEO)} preview="loading" />
      <LinkCardView block={card("page", "https://example.com/")} preview={null} />
    </div>
  );
}

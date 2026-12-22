/// <reference lib="dom" />
/**
 * @module
 * The plain link card in each state its spec lists (link-card.md section 5), the app's own
 * `LinkCardView` over a stand-in canvas, in whichever theme the story runs: a page with no title
 * of its own, a very long title and address, a card stored at the old size with no room for a
 * picture, the picture being read (a skeleton in its final size), the picture read, the Load
 * preview and Refresh preview asks, and previews off. A last card reads its picture a moment
 * after it is drawn, so the story can hold that the arrival moves nothing.
 */
import { type ReactNode, useEffect, useState } from "react";
import type { SceneBlock } from "@notorious/canvas";
import { LINK_CARD_PICTURE_HEIGHT, LINK_CARD_SIZE, NO_STYLE } from "@notorious/model/blocks";
import { LinkCardView } from "../../packages/app/src/blocks/linkCard/card.tsx";

/**
 * How long the arriving card waits before its picture is read, in milliseconds.
 */
export const ARRIVAL_DELAY = 400;

/**
 * A 4:3 picture painted for the story, as a `data:` address.
 */
function picture(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 300;
  canvas.height = 225;
  const context = canvas.getContext("2d");
  if (context === null) return "";
  const gradient = context.createLinearGradient(0, 0, 300, 225);
  gradient.addColorStop(0, "#334155");
  gradient.addColorStop(1, "#f97316");
  context.fillStyle = gradient;
  context.fillRect(0, 0, 300, 225);
  return canvas.toDataURL("image/png");
}

/**
 * A plain link card `h` tall at `href` with `title`.
 */
function card(id: string, href: string, h: number, title = ""): SceneBlock {
  return {
    id,
    kind: "linkCard",
    x: 0,
    y: 0,
    w: LINK_CARD_SIZE.w,
    h,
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

/**
 * A picture 1 pixel wide and 20,000 tall, as a `data:` address: a page's hostile picture.
 */
function tallPicture(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 20_000;
  const context = canvas.getContext("2d");
  if (context !== null) {
    context.fillStyle = "#f97316";
    context.fillRect(0, 0, 1, 20_000);
  }
  return canvas.toDataURL("image/png");
}

/**
 * A title of 10,000 characters: words that wrap, then a run that never breaks.
 */
const HUGE_TITLE = `${"A title that goes on and on ".repeat(300)}${"W".repeat(1_600)}`.slice(
  0,
  10_000,
);

/**
 * One case of the story, found by its name.
 */
function Case(props: { readonly name: string; readonly children: ReactNode }): ReactNode {
  return <div data-case={props.name}>{props.children}</div>;
}

/**
 * A card that reads its picture `ARRIVAL_DELAY` after it is drawn.
 */
function ArrivingCard(props: { readonly shown: string }): ReactNode {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), ARRIVAL_DELAY);
    return () => clearTimeout(timer);
  }, []);
  return (
    <LinkCardView
      block={card("arriving", "https://example.com/arriving", LINK_CARD_PICTURE_HEIGHT)}
      preview={arrived ? { title: "A page with a picture", picture: props.shown } : "loading"}
    />
  );
}

/**
 * A title with words that wrap and a run that never breaks, and an address as long as the
 * longest the model keeps.
 */
const LONG_TITLE = `${"A very long title that goes on and on ".repeat(8)}${"W".repeat(120)}`;
const LONG_ADDRESS = `https://example.com/${"a-very-long-path-segment/".repeat(12)}${
  "x".repeat(100)
}`;

/**
 * The cards, each in its own case.
 */
export function LinkCardStatesStory(): ReactNode {
  const shown = picture();
  const small = LINK_CARD_SIZE.h;
  const tall = LINK_CARD_PICTURE_HEIGHT;
  return (
    <div
      className="flex flex-wrap items-start gap-6 bg-background p-6"
      style={{ width: 1500 }}
      data-story-canvas=""
    >
      <Case name="no-title">
        <LinkCardView
          block={card("no-title", "https://www.example.com/plan", small)}
          preview={null}
        />
      </Case>
      <Case name="long">
        <LinkCardView block={card("long", LONG_ADDRESS, small, LONG_TITLE)} preview={null} />
      </Case>
      <Case name="no-room">
        <LinkCardView
          block={card("no-room", "https://example.com/old", small, "Saved at the old size")}
          preview={{ title: "", picture: shown }}
        />
      </Case>
      <Case name="loading">
        <LinkCardView
          block={card("loading", "https://example.com/loading", tall)}
          preview="loading"
        />
      </Case>
      <Case name="ready">
        <LinkCardView
          block={card("ready", "https://example.com/ready", tall)}
          preview={{ title: "A page with a picture", picture: shown }}
          page={{ site: "Example", description: "What the page says about itself." }}
        />
      </Case>
      <Case name="ask-load">
        <LinkCardView
          block={card("ask-load", "https://example.com/shared", small)}
          preview={null}
          ask={{ kind: "load", run: () => {} }}
        />
      </Case>
      <Case name="ask-refresh">
        <LinkCardView
          block={card("ask-refresh", "https://example.com/kept", tall)}
          preview={{ title: "A kept page", picture: shown }}
          ask={{ kind: "refresh", run: () => {} }}
        />
      </Case>
      <Case name="off">
        <LinkCardView block={card("off", "https://example.com/off", small)} preview={null} />
      </Case>
      <Case name="hostile">
        <LinkCardView
          block={card("hostile", "https://example.com/hostile", tall, HUGE_TITLE)}
          preview={{ title: "", picture: tallPicture() }}
        />
      </Case>
      <Case name="arriving">
        <ArrivingCard shown={shown} />
      </Case>
    </div>
  );
}

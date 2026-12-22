/// <reference lib="dom" />
/**
 * @module
 * The board link card's parts that need no board around them (board-link.md section 5), the app's
 * own `BoardLinkCard` over a stand-in canvas, in whichever theme the story runs: the preview
 * being painted (a skeleton in its final size), a card the page has told nothing yet (unknown, "A
 * link to another board"), a new sub board's name being typed over the card's top, and a card
 * whose preview arrives a moment after it is drawn, so the story can hold that the arrival moves
 * nothing.
 */
import { type ReactNode, useEffect, useState } from "react";
import type { LinkPreview, SceneBlock, SceneLink } from "@notorious/canvas";
import { NO_STYLE } from "@notorious/model/blocks";
import { BoardLinkCard } from "../../packages/app/src/blocks/boardLink/card.tsx";
import { CardActionsContext } from "../../packages/app/src/blocks/shared/cardActions.ts";

/**
 * How long the arriving card waits before its preview is read, in milliseconds.
 */
export const PREVIEW_DELAY = 400;

/**
 * The tiles of a preview, laid out in the canvas's frame.
 */
const PREVIEW: LinkPreview = Object.freeze({
  key: "story",
  tiles: Object.freeze([
    { x: 12, y: 10, w: 40, h: 30, tone: "neutral" as const },
    { x: 60, y: 14, w: 36, h: 44, tone: "amber" as const },
    { x: 104, y: 18, w: 40, h: 28, tone: "blue" as const },
    { x: 20, y: 52, w: 52, h: 34, tone: "blue" as const },
  ]),
});

/**
 * A board link card `id` with `link`, or none for a card the page has told nothing.
 */
function card(id: string, link: SceneLink | undefined): SceneBlock {
  return {
    id,
    kind: "boardLink",
    x: 0,
    y: 0,
    w: 320,
    h: 220,
    title: "",
    text: "",
    parent: null,
    collapsed: false,
    z: "",
    style: NO_STYLE,
    locked: false,
    lockedBy: null,
    target: "01JB8QBDGT0000000000000002",
    ...(link === undefined ? {} : { link }),
  };
}

/**
 * Budget's look with `preview`.
 */
function budget(preview: LinkPreview | null): SceneLink {
  return { state: "ok", name: "Budget", project: null, preview };
}

/**
 * One case of the story, found by its name.
 */
function Case(props: { readonly name: string; readonly children: ReactNode }): ReactNode {
  return <div data-case={props.name}>{props.children}</div>;
}

/**
 * A card that reads its preview `PREVIEW_DELAY` after it is drawn.
 */
function ArrivingCard(): ReactNode {
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArrived(true), PREVIEW_DELAY);
    return () => clearTimeout(timer);
  }, []);
  return <BoardLinkCard block={card("arriving", budget(arrived ? PREVIEW : null))} results={[]} />;
}

/**
 * The cards, each in its own case.
 */
export function BoardLinkPartsStory(): ReactNode {
  return (
    <div
      className="flex flex-wrap items-start gap-6 bg-background p-6"
      style={{ width: 1100 }}
      data-story-canvas=""
    >
      <Case name="ready">
        <BoardLinkCard block={card("ready", budget(PREVIEW))} results={[]} />
      </Case>
      <Case name="painting">
        <BoardLinkCard block={card("painting", budget(null))} results={[]} />
      </Case>
      <Case name="unknown">
        <BoardLinkCard block={card("unknown", undefined)} results={[]} />
      </Case>
      <Case name="naming">
        <CardActionsContext.Provider value={{ run: () => {}, naming: "naming" }}>
          <BoardLinkCard block={card("naming", budget(PREVIEW))} results={[]} />
        </CardActionsContext.Provider>
      </Case>
      <Case name="arriving">
        <ArrivingCard />
      </Case>
    </div>
  );
}

/// <reference lib="dom" />
/**
 * @module
 * Every skeleton and the content that lands in it, side by side (#3450, design specification
 * 4.11.4): a board link card whose picture is painted, a link card whose preview is read, a Home
 * card whose picture is read, an image block whose picture is decoded, and a panel's list whose rows are read. Each pair is drawn with its
 * skeleton first; `LANDED_EVENT` on the page lands the content in all of them at once, so a play can
 * read each box's rectangle before and after (`layoutShiftPlays.ts`).
 */
import { type ReactNode, useEffect, useState } from "react";
import type { LinkPreview, SceneBlock, SceneLink } from "@notorious/canvas";
import { newLinkCardSize, NO_STYLE } from "@notorious/model/blocks";
import { BoardLinkCard } from "../../packages/app/src/blocks/boardLink/card.tsx";
import { LinkCardView } from "../../packages/app/src/blocks/linkCard/card.tsx";
import { CardPreviews } from "../../packages/app/src/cardPreviews.ts";
import { PreviewedBoardCard } from "../../packages/app/src/homeCardPreview.tsx";
import { LoadingRegion } from "../../packages/app/src/loadingRegion.tsx";
import { ImageCard } from "../../packages/plugin-images/src/imageCard.tsx";

/**
 * The page event that lands the content in every pair.
 */
export const LANDED_EVENT = "notorious-content-landed";

/**
 * The board's id the Home card reads its picture of.
 */
const BOARD = "01JB8Q00000000000000000BRD";

/**
 * Whether the content has landed, read from the page event.
 */
function useLanded(): boolean {
  const [landed, setLanded] = useState(false);
  useEffect(() => {
    const land = () => setLanded(true);
    globalThis.addEventListener(LANDED_EVENT, land);
    return () => globalThis.removeEventListener(LANDED_EVENT, land);
  }, []);
  return landed;
}

/**
 * The tiles of a board link's preview.
 */
const PREVIEW: LinkPreview = Object.freeze({
  key: "story",
  tiles: Object.freeze([
    { x: 12, y: 10, w: 40, h: 30, tone: "neutral" as const },
    { x: 60, y: 14, w: 36, h: 44, tone: "amber" as const },
  ]),
});

/**
 * A block with the fields every card has.
 */
function block(id: string, fields: Record<string, unknown>): SceneBlock {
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
    ...fields,
  };
}

/**
 * The look of a board link whose picture is `preview`.
 */
function look(preview: LinkPreview | null): SceneLink {
  return { state: "ok", name: "Budget", project: null, preview };
}

/**
 * A 1 by 1 PNG as base64, which a card reads as its board's picture.
 */
const PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/**
 * The previews of Home's cards, answering the picture once the content has landed.
 */
function previewsLanding(landed: Promise<void>): CardPreviews {
  return new CardPreviews({
    read: async () => {
      await landed;
      return {
        preview: {
          look: "light",
          seq: 1,
          area: { x: 0, y: 0, w: 100, h: 100 },
          width: 1,
          height: 1,
          data: PICTURE,
        },
      };
    },
    address: (data) => `data:image/png;base64,${data}`,
    revoke: () => {},
  });
}

/**
 * A pair: `name` marks it, its box is what the play reads.
 */
function Pair(
  props: { readonly name: string; readonly children: ReactNode },
): ReactNode {
  return <div data-shift-pair={props.name}>{props.children}</div>;
}

/**
 * A Home card whose picture is read once the content lands.
 */
function HomeCard(): ReactNode {
  const [previews] = useState(() =>
    previewsLanding(
      new Promise<void>((resolve) => {
        globalThis.addEventListener(LANDED_EVENT, () => resolve(), {
          once: true,
        });
      }),
    )
  );
  return (
    <div style={{ width: 280 }}>
      <PreviewedBoardCard
        title="Trip budget"
        tone="blue"
        icon="board"
        preview="tiles"
        blocks={[]}
        meta="Edited just now"
        starred={false}
        working="none"
        menuLabel="More actions for Trip budget"
        menu={() => {}}
        onClick={() => {}}
        previews={previews}
        board={BOARD}
        look="light"
      />
    </div>
  );
}

/**
 * A panel's list whose rows are read once the content lands.
 */
function PanelRows(): ReactNode {
  const landed = useLanded();
  return (
    <div
      className="flex flex-col bg-card p-4"
      style={{ width: 360, height: 240 }}
    >
      <LoadingRegion busy={!landed} region="Activity" count={3} rowHeight={40}>
        <ul className="flex flex-col">
          {["Moved Plan", "Edited Notes", "Added Ideas"].map((row) => (
            <li key={row} className="flex h-10 items-center text-body">
              {row}
            </li>
          ))}
        </ul>
      </LoadingRegion>
    </div>
  );
}

/**
 * A 2 by 1 PNG as base64, a different address from the Home card's, so the two pictures never
 * share a cached decode.
 */
const IMAGE_PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGMwTps5M80YAAhlAmVtsyqYAAAAAElFTkSuQmCC";

/**
 * An image block (above 35 percent, where it is a card) whose picture is waiting, then ready: the
 * placeholder and the picture fill the block's stored box.
 */
function ImagePair(): ReactNode {
  const landed = useLanded();
  return (
    <Pair name="image">
      <ImageCard
        block={block("image", {
          kind: "image",
          w: 240,
          h: 160,
          text: "A harbor",
          picture: landed
            ? {
              state: "ready",
              bitmap: null,
              url: `data:image/png;base64,${IMAGE_PICTURE}`,
              color: null,
            }
            : { state: "loading", bitmap: null, url: null, color: null },
        })}
        results={[]}
      />
    </Pair>
  );
}

/**
 * Board link and link cards whose content lands.
 */
function Cards(): ReactNode {
  const landed = useLanded();
  return (
    <>
      <Pair name="board link">
        <BoardLinkCard
          block={block("board-link", {
            target: BOARD,
            link: look(landed ? PREVIEW : null),
          })}
          results={[]}
        />
      </Pair>
      <Pair name="link card">
        <LinkCardView
          block={block("link-card", {
            kind: "linkCard",
            ...newLinkCardSize("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
            href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          })}
          preview={landed
            ? {
              title: "A talk about boards",
              picture: `data:image/png;base64,${PICTURE}`,
            }
            : "loading"}
        />
      </Pair>
    </>
  );
}

/**
 * Every pair, skeleton first.
 */
export function LayoutShiftStory(): ReactNode {
  return (
    <div
      className="nui-app nui-root flex flex-wrap items-start gap-6 bg-background p-6"
      style={{ width: 1100 }}
      data-story-canvas=""
    >
      <Cards />
      <Pair name="home card">
        <HomeCard />
      </Pair>
      <Pair name="panel rows">
        <PanelRows />
      </Pair>
      <ImagePair />
    </div>
  );
}

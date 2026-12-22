/**
 * @module
 * The player of an embedded video on the board (#182, ADR-0259). Nothing here exists until the
 * person plays a link card of a listed provider (`app.embed.activate`): until then the board holds
 * no frame, makes no request and loads nothing from a video site. The one frame that exists is
 * placed over the card from the camera (`playerPlace`), sandboxed (`EMBED_SANDBOX`), given only the
 * permissions to play and go full screen, and loaded from the provider's privacy-enhanced player
 * address that `readEmbed` built from checked parts.
 *
 * The frame is put away (the card shows again) when the card is gone or no longer a listed
 * provider's, when it is wholly off screen, when it is narrower than 200 pixels on screen, on
 * Escape while the page has the keyboard, and with Close player. A player takes the keyboard when
 * it is clicked and a page in another origin hears no key from it, so Escape cannot reach the
 * board from inside the frame; Close player is always there, and clicking the board hands the
 * keyboard back.
 */
import { memo, type ReactNode, useEffect, useState } from "react";
import { EMBED_ALLOW, EMBED_REFERRER_POLICY, EMBED_SANDBOX, readEmbed } from "@notorious/protocol";
import { PICTURE_FADE_MS } from "@notorious/canvas";
import { linkCardName } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import { type PlayerCard, type PlayerPlace, playerPlace } from "./embedFrame.ts";
import { useSize } from "./elementSize.ts";
import { useTranslate } from "./language.ts";
import { foreignEvent } from "./keyboard/eventOrigin.ts";
import { useBoardStore } from "./store/boardStore.ts";

/**
 * The document listener that puts an open player away on Escape. It ignores a press that came out
 * of a tool's shadow root (ADR-0566 addendum).
 */
export function playerEscapeListener(close: () => void): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent) => {
    if (!foreignEvent(event) && event.key === "Escape") close();
  };
}

/**
 * What the layer reads of the board: a card by its id. The board's controller is one; a story
 * passes a stand-in so the real layer runs without a board behind it.
 */
export interface EmbedSource {
  block(id: string): (PlayerCard & { readonly title: string; readonly href?: string }) | undefined;
}

/**
 * The height of the bar above the frame that holds Close player, in pixels.
 */
const BAR_HEIGHT = 28;

/**
 * How long a frame may take to report its load before it is shown anyway, in milliseconds.
 */
export const EMBED_LOAD_LIMIT_MS = 8_000;

/**
 * The frame and its bar, for a player at `place`. A player is always labeled with its provider and
 * the card's name.
 */
export function EmbedPlayerView(props: {
  readonly src: string;
  readonly label: string;
  readonly block: string;
  readonly place: PlayerPlace;
  readonly onClose: () => void;
  /**
   * Keeps the placeholder on show whatever the frame does, for a story of the wait.
   */
  readonly holdPlaceholder?: boolean;
}): ReactNode {
  const { place } = props;
  const translate = useTranslate();
  const [loaded, setLoaded] = useState(false);
  // A frame that never reports its load is shown anyway, so the player is never left clear.
  useEffect(() => {
    const timer = setTimeout(() => setLoaded(true), EMBED_LOAD_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div
      data-embed-player={props.block}
      className="pointer-events-auto absolute z-[var(--z-raised)] flex flex-col overflow-hidden rounded-[var(--radius-island)] border bg-popover shadow-float"
      style={{
        left: place.x,
        top: place.y - BAR_HEIGHT,
        width: place.w,
        height: place.h + BAR_HEIGHT,
      }}
    >
      <div
        className="flex shrink-0 items-center justify-between gap-[var(--space-2)] px-[var(--space-2)] text-popover-foreground"
        style={{ height: BAR_HEIGHT }}
      >
        <span className="truncate text-caption" dir="auto">{props.label}</span>
        <Nui.Button size="sm" variant="ghost" onClick={props.onClose}>
          {translate("emb.close")}
        </Nui.Button>
      </div>
      <PlayerFrame
        src={props.src}
        label={props.label}
        loaded={loaded && props.holdPlaceholder !== true}
        onLoad={() => setLoaded(true)}
      />
    </div>
  );
}

/**
 * The sandboxed frame and the placeholder it fades in over (#160, ADR-0265). Until the player's
 * page has loaded the frame is the size of the card on a neutral fill, with the frame itself
 * clear; when it loads the frame eases in over `PICTURE_FADE_MS` (none for a reader who asks for
 * reduced motion). The frame's sandbox, permissions and referrer policy are the same either way.
 */
export function PlayerFrame(props: {
  readonly src: string;
  readonly label: string;
  readonly loaded: boolean;
  readonly onLoad: () => void;
}): ReactNode {
  return (
    <div
      data-embed-frame={props.loaded ? "ready" : "loading"}
      className="relative min-h-0 w-full flex-1 bg-muted"
    >
      <iframe
        title={props.label}
        src={props.src}
        sandbox={EMBED_SANDBOX}
        allow={EMBED_ALLOW}
        allowFullScreen
        referrerPolicy={EMBED_REFERRER_POLICY}
        onLoad={props.onLoad}
        className="absolute inset-0 h-full w-full border-0 bg-[var(--embed-curtain)] transition-opacity ease-[var(--ease-out-strong)] motion-reduce:transition-none"
        style={{
          opacity: props.loaded ? 1 : 0,
          transitionDuration: `${PICTURE_FADE_MS}ms`,
        }}
      />
    </div>
  );
}

/**
 * The player of the card that plays, or nothing while none does. `revision` changes with the board,
 * so a card that moves, changes its address or goes is followed. `stop` puts the player away when
 * the board must (the card left the screen); `close` is the person's (Escape, Close player) and
 * also hands the keyboard back to the board.
 */
export const EmbedLayer = memo(function EmbedLayer(
  props: {
    readonly controller: EmbedSource | null;
    readonly revision: number;
    readonly stop: () => void;
    readonly close: () => void;
  },
): ReactNode {
  const playing = useBoardStore((state) => state.playing);
  const camera = useBoardStore((state) => state.camera);
  const [ref, size] = useSize();
  const { controller, stop, close } = props;
  const card = playing === null ? undefined : controller?.block(playing);
  const embed = readEmbed(card?.href);
  const measured = size.width > 0 && size.height > 0;
  const result = playing === null || card === undefined || embed === undefined
    ? null
    : playerPlace(card, camera, size);
  const place = result !== null && "place" in result ? result.place : null;
  // A player that must go is put away, but not before the board has been measured.
  const goes = playing !== null && (card === undefined || embed === undefined ||
    (measured && result !== null && "putAway" in result));
  useEffect(() => {
    if (goes) stop();
  }, [goes, stop]);
  useEffect(() => {
    if (playing === null) return;
    const onKey = playerEscapeListener(close);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [playing, close]);
  return (
    <div
      ref={ref}
      data-embed-layer=""
      className="pointer-events-none absolute inset-0 z-[var(--z-raised)]"
    >
      {playing === null || card === undefined || embed === undefined || place === null
        ? null
        : (
          <EmbedPlayerView
            src={embed.playerUrl}
            block={playing}
            label={`${embed.providerName}: ${linkCardName(card)}`}
            place={place}
            onClose={close}
          />
        )}
    </div>
  );
});

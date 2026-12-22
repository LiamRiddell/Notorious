/**
 * @module
 * A link card's card close up (#181, ADR-0120), laid out as the reference whiteboard's (fiveStars
 * parity/linkCard.md): a picture at its top when it has one, its site row, its name (its title, or
 * else its site) in two lines and its address without the scheme in four, in its fill, with an open
 * button in its top end corner. The name and the address are plain text in their own direction,
 * never markup. Only the open button takes the pointer, and it opens the address through
 * `app.link.follow` and the core; a press anywhere else reaches the board, which selects the card.
 *
 * A card whose address is a YouTube, Vimeo or Loom video (#182, ADR-0268) also shows the
 * provider's thumbnail at its top and, while the card has no title of its own, the
 * provider's title, when Link previews is on and the core has them. The thumbnail is the core's
 * checked bytes shown from a `blob:` address, never a remote one; the title is plain text. They
 * belong to this device and are never stored in the board: a card with previews off, or before
 * they arrive, is the plain link card.
 */
import { type CSSProperties, memo, type ReactNode, useContext, useState } from "react";
import {
  embedCardHeight,
  LINK_CARD,
  LINK_CARD_PICTURE,
  linkCardEmbed,
  linkCardName,
  linkCardShowsPicture,
  linkCardSite,
  linkCardView,
  PLAY_GLYPH_SHARE,
  playGlyphDiameter,
} from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import { CardActionsContext } from "../shared/cardActions.ts";
import { cardStyle } from "../shared/cardStyle.ts";
import { type ShownPreview, useEmbedPreviewState } from "../shared/embedPreview.ts";
import { linkPreviews, useLinkPreview } from "../shared/linkPreview.ts";
import { translate } from "../shared/worded.ts";
import type { CardBodyProps, SceneBlock } from "../shared/contract.ts";
import { side } from "../shared/cardSide.ts";

/**
 * The disc and triangle (the icon table's `play`, filled, #2343) drawn on a card shown as an embed (#182, ADR-0270). It is a picture only:
 * a press on it reaches the board, whose scene plays the video (`playAt`), so it takes no pointer
 * and no focus here.
 */
export function PlayGlyph(props: { readonly w: number; readonly h: number }): ReactNode {
  const diameter = playGlyphDiameter(props.w, props.h);
  if (diameter <= 0) return null;
  return (
    <span
      data-play-glyph=""
      aria-hidden="true"
      style={{
        position: "absolute",
        left: "50%",
        top: "50%",
        transform: "translate(-50%, -50%)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        width: diameter,
        height: diameter,
        borderRadius: "50%",
        background: "var(--embed-play)",
        color: "var(--embed-ground)",
        pointerEvents: "none",
      }}
    >
      <Nui.Icon name="play" filled size={Math.round(diameter * PLAY_GLYPH_SHARE)} />
    </span>
  );
}

/**
 * A picture the embed may draw: a `blob:` address the page made from the core's checked bytes, or
 * a `data:` image. Any other address (a remote one, a script, a file) is no picture, so nothing but
 * this device's own bytes is ever fetched or run for a card.
 */
function shownPicture(picture: string | null): string | null {
  if (picture === null) return null;
  const plain =
    /^(?:blob:[A-Za-z0-9:/._-]+|data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+)$/;
  return plain.test(picture) ? picture : null;
}

/**
 * A card shown as an embed (#182, ADR-0270): a 16:9 still, the provider's thumbnail when the page
 * has it and a dark ground until then, the play glyph at its middle and the card's name at its
 * foot, in white over a shade. Its height is its width over 16:9 whatever it holds, so the player
 * over it fits exactly.
 */
function EmbedCardView(
  props: { readonly block: SceneBlock; readonly name: string; readonly image: string | null },
): ReactNode {
  const { block, name } = props;
  const image = shownPicture(props.image);
  const provider = linkCardEmbed(block)?.providerName ?? "";
  // Its own height: the scene draws a card at the height it reports, so a height taken from the
  // block would only ever repeat the last one drawn.
  const height = embedCardHeight(side(block.w));
  return (
    <div
      inert
      data-link-card=""
      data-link-view="embed"
      {...(image === null ? {} : { "data-link-preview": "" })}
      aria-label={name}
      style={{
        position: "relative",
        overflow: "hidden",
        width: side(block.w),
        height,
        borderRadius: "var(--card-radius-board)",
        background: "var(--embed-ground)",
        pointerEvents: "none",
      }}
    >
      {image === null ? null : (
        <img
          src={image}
          alt=""
          draggable={false}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
          }}
        />
      )}
      <PlayGlyph w={side(block.w)} h={height} />
      <div
        className="text-label"
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          padding: "var(--space-5) var(--card-padding-board) var(--space-3)",
          color: "var(--embed-foreground)",
          background: "linear-gradient(to top, var(--embed-scrim), transparent)",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        <span dir="auto">{name}</span>
        {provider === "" ? null : (
          <span
            style={{
              opacity: "var(--opacity-secondary)",
              marginInlineStart: "var(--space-2)",
            }}
            className="text-caption"
          >
            {provider}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The parts of a plain link card laid out as the reference whiteboard's (fiveStars
 * parity/linkCard.md), each value a kit token: the card at `radius-md` with a 1 px `border` edge
 * and no shadow, the picture inset
 * `space-2` inside the edge at `radius-xs`, the text `space-unit` times 7 in, the site row's mark
 * `space-6` square, and the open button `control-md` square at `radius-md`.
 */
const CARD_LOOK = Object.freeze(
  {
    card: {
      position: "relative",
      boxSizing: "border-box",
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
      borderRadius: "var(--radius-md)",
      border: "var(--stroke-hairline) solid var(--border)",
      background: "var(--card)",
      color: "var(--card-foreground)",
      boxShadow: "none",
      pointerEvents: "none",
    },
    picture: {
      position: "relative",
      flex: "none",
      margin: "var(--space-2) var(--space-2) 0",
      aspectRatio: `${LINK_CARD_PICTURE.w} / ${LINK_CARD_PICTURE.h}`,
      borderRadius: "var(--radius-xs)",
      overflow: "hidden",
      background: "var(--skeleton)",
    },
    text: {
      display: "flex",
      flexDirection: "column",
      gap: "var(--space-2)",
      minHeight: 0,
      padding: "calc(var(--space-unit) * 7)",
    },
    site: {
      display: "flex",
      alignItems: "center",
      gap: "var(--space-2)",
      minWidth: 0,
      color: "var(--muted-foreground)",
    },
    mark: {
      flex: "none",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      width: "var(--space-6)",
      height: "var(--space-6)",
      borderRadius: "var(--radius-full)",
      background: "var(--muted)",
      color: "var(--card-foreground)",
    },
    open: {
      position: "absolute",
      insetBlockStart: "var(--space-3)",
      insetInlineEnd: "var(--space-3)",
      width: "var(--control-md)",
      height: "var(--control-md)",
      borderRadius: "var(--radius-md)",
      border: "none",
      color: "var(--card-foreground)",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      pointerEvents: "auto",
      cursor: "pointer",
    },
  } as const satisfies Record<string, CSSProperties>,
);

/**
 * Text cut to `lines` lines with an ellipsis.
 */
function clamped(lines: number): CSSProperties {
  return {
    display: "-webkit-box",
    WebkitLineClamp: lines,
    WebkitBoxOrient: "vertical",
    overflow: "hidden",
    overflowWrap: "anywhere",
    margin: 0,
  };
}

/**
 * The text a plain card's description shows: its address without the scheme or a closing slash,
 * until a page's own description is read (#1744). Plain text, never markup.
 */
export function linkCardDescription(href: string | undefined): string {
  if (href === undefined) return "";
  return href.replace(/^(?:https?:\/\/|mailto:)/, "").replace(/\/$/, "");
}

/**
 * The first letter of a site's name, as the site row's mark shows it until a page's own icon is
 * read: none for no site.
 */
export function siteLetter(site: string): string {
  return (Array.from(site.replace(/^www\./, ""))[0] ?? "").toLocaleUpperCase();
}

/**
 * The open button inside the card's top end corner (the reference whiteboard's 36 px button): it
 * runs
 * `app.link.follow` through the card actions, which asks before a site's first visit. Out of the
 * Tab order, as every card control is: the toolbar and the menu offer the same.
 */
function OpenButton(props: { readonly block: SceneBlock }): ReactNode {
  const actions = useContext(CardActionsContext);
  const label = translate("link.open");
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      data-link-open=""
      data-edit-keep=""
      className="bg-[var(--muted)] pressed:bg-[var(--accent-pressed)] pressed:scale-[var(--scale-pressed)] motion-reduce:pressed:scale-100 transition-[background-color,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
      style={CARD_LOOK.open}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        actions.run("app.link.follow", { block: props.block.id });
      }}
    >
      <Nui.Icon name="external-link" size="sm" />
    </button>
  );
}

/**
 * The reference whiteboard's 12 px site name and 18 px semibold title, between the kit's type
 * steps, made from its
 * `space-unit` and its sans (fiveStars parity/linkCard.md).
 */
const SITE_TYPE: CSSProperties = Object.freeze({
  fontFamily: "var(--font-sans)",
  fontSize: "calc(var(--space-unit) * 3)",
  lineHeight: "var(--space-4)",
  fontWeight: 400,
});
const TITLE_TYPE: CSSProperties = Object.freeze({
  fontFamily: "var(--font-sans)",
  fontSize: "calc(var(--space-unit) * 4.5)",
  lineHeight: "var(--space-6)",
  fontWeight: 600,
  color: "var(--card-foreground)",
});

/**
 * The picture at the card's top: the page's picture once it is read, a skeleton in its final
 * size while it is being read, so nothing moves when it lands; nothing at all for a card with
 * none. The picture fades in over the skeleton in `duration-swap` on `ease-standard` once it has
 * decoded, and at once under reduced motion (link-card.md section 11).
 */
function CardPicture(
  props: { readonly picture: string | null; readonly loading: boolean },
): ReactNode {
  const [decoded, setDecoded] = useState(false);
  const image = shownPicture(props.picture);
  if (image === null && !props.loading) return null;
  return (
    <div data-link-picture={image === null ? "loading" : "ready"} style={CARD_LOOK.picture}>
      {image === null ? null : (
        <img
          src={image}
          alt=""
          draggable={false}
          onLoad={() => setDecoded(true)}
          className="transition-opacity duration-[var(--duration-swap)] ease-[var(--ease-standard)] motion-reduce:transition-none [:root[data-reduced-motion]_&]:transition-none"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            maxWidth: "none",
            objectFit: "cover",
            opacity: decoded ? 1 : 0,
          }}
        />
      )}
    </div>
  );
}

/**
 * A plain link card as the reference whiteboard draws it (fiveStars parity/linkCard.md), its header
 * drawn above it by the board's one shared block header: the card at the size it is stored at, the
 * page's picture at its top when the card has room for one, its site row, its title clamped to two
 * lines and its description clamped to four, with the open button in the top end corner. A card
 * saved before keeps its size and its text fits inside it; hover changes nothing.
 */
function PlainCardView(
  props: {
    readonly block: SceneBlock;
    readonly name: string;
    readonly picture: string | null;
    readonly loading: boolean;
    /**
     * The page's own site name and description, once its preview is read.
     */
    readonly page?: { readonly site: string; readonly description: string } | undefined;
    /**
     * What the person may press to read the page's preview: Load for a link someone else or an
     * agent added and nothing kept yet, Refresh once one is kept; none for neither.
     */
    readonly ask?: PreviewAsk | undefined;
  },
): ReactNode {
  const { block, name, picture, loading } = props;
  const site = props.page?.site || linkCardSite(block.href);
  const description = props.page?.description || linkCardDescription(block.href);
  const width = side(block.w);
  const height = side(block.h);
  const room = linkCardShowsPicture(width, height);
  const shows = room && (loading || shownPicture(picture) !== null);
  return (
    <div
      data-link-card=""
      data-link-view="card"
      {...(shows ? { "data-link-preview": "" } : {})}
      aria-label={name}
      style={{ ...CARD_LOOK.card, ...cardStyle(LINK_CARD, block.style), width, height }}
    >
      {room ? <CardPicture picture={picture} loading={loading} /> : null}
      <div data-link-text="" style={CARD_LOOK.text}>
        <div data-link-site="" style={{ ...CARD_LOOK.site, ...SITE_TYPE }}>
          <span aria-hidden="true" style={CARD_LOOK.mark}>{siteLetter(site)}</span>
          <bdi style={{ ...clamped(1), minWidth: 0 }}>{site}</bdi>
        </div>
        <p data-link-title="" dir="auto" title={name} style={{ ...clamped(2), ...TITLE_TYPE }}>
          {name}
        </p>
        <p
          data-link-description=""
          dir="auto"
          title={description}
          className="text-small"
          style={{ ...clamped(4), color: "var(--muted-foreground)" }}
        >
          {description}
        </p>
      </div>
      {props.ask === undefined ? null : <AskButton ask={props.ask} />}
      <OpenButton block={block} />
    </div>
  );
}

/**
 * The link card drawn with the preview its provider's video has, if any: the provider's title
 * stands in for the card's name while the card has none of its own, and the thumbnail shows at
 * the card's top, or fills the card shown as an embed.
 */
export function LinkCardView(
  props: {
    readonly block: SceneBlock;
    readonly preview: ShownPreview | null | "loading";
    readonly page?: { readonly site: string; readonly description: string } | undefined;
    readonly ask?: PreviewAsk | undefined;
  },
): ReactNode {
  const { block } = props;
  const preview = props.preview === "loading" ? null : props.preview;
  // A title of the card's own wins; else the provider's, kept to plain text.
  const own = block.title.trim() !== "";
  const name = !own && preview !== null && preview.title !== ""
    ? preview.title
    : linkCardName(block, translate("canvas.noAddress"));
  const image = preview?.picture ?? null;
  if (linkCardView(block) === "embed") {
    return <EmbedCardView block={block} name={name} image={image} />;
  }
  return (
    <PlainCardView
      block={block}
      name={name}
      picture={image}
      loading={props.preview === "loading"}
      page={props.page}
      ask={props.ask}
    />
  );
}

/**
 * The link card's read-only card.
 */
export const LinkCardBody = memo(function LinkCardBody(props: CardBodyProps): ReactNode {
  const { block } = props;
  // A video's card reads its provider's preview (ADR-0268); any other page's, this device's kept
  // preview (ADR-0433), fetched only as `previewModeFor` allows.
  const video = linkCardEmbed(block) !== undefined;
  const embed = useEmbedPreviewState(video ? block.href : undefined);
  const page = useLinkPreview(video ? undefined : block.href, block.created);
  if (video) return <LinkCardView block={block} preview={embed} />;
  const shown = page.preview;
  const href = block.href;
  const ask: PreviewAsk | undefined = !page.on || href === undefined || page.loading
    ? undefined
    : shown !== null
    ? { kind: "refresh", run: () => linkPreviews.request(href, "refresh") }
    : page.own
    ? undefined
    : { kind: "load", run: () => linkPreviews.request(href, "refresh") };
  return (
    <LinkCardView
      block={block}
      preview={shown === null ? null : { title: shown.title, picture: shown.picture }}
      page={shown === null ? undefined : { site: shown.site, description: shown.description }}
      ask={ask}
    />
  );
});

/**
 * A press that reads a page's preview because the person asked: Load for a link someone else or an
 * agent added with nothing kept yet, Refresh for one kept. It calls this window's store directly,
 * never a registered command, so no agent's command can make a device fetch (security review M3).
 */
export interface PreviewAsk {
  readonly kind: "load" | "refresh";
  run(): void;
}

/**
 * The Load preview or Refresh preview button, beside the open button in the card's top end corner.
 */
function AskButton(props: { readonly ask: PreviewAsk }): ReactNode {
  const label = translate(props.ask.kind === "load" ? "link.loadPreview" : "link.refreshPreview");
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      title={label}
      data-link-ask={props.ask.kind}
      data-edit-keep=""
      className="bg-[var(--muted)] pressed:bg-[var(--accent-pressed)] pressed:scale-[var(--scale-pressed)] motion-reduce:pressed:scale-100 transition-[background-color,scale] duration-[var(--duration-fast)] ease-[var(--ease-standard)] focus-visible:outline-2 focus-visible:outline-[var(--ring)]"
      style={{
        ...CARD_LOOK.open,
        insetInlineEnd: "calc(var(--space-3) + var(--control-md) + var(--space-2))",
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        props.ask.run();
      }}
    >
      <Nui.Icon name={props.ask.kind === "load" ? "download" : "refresh-cw"} size="sm" />
    </button>
  );
}

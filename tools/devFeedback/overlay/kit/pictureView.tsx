/**
 * @module
 * The pictures of a thread, drawn with the kit (ADR-0618, ADR-0621). Each picture is a figure at its
 * final size with a skeleton where it will be, so nothing jumps when it arrives; it is read from the
 * server only when it comes near view; pressing it opens it larger in the kit's dialog, which Escape
 * or its Close button closes and which gives focus back. A before and an after sit side by side.
 * Alt text comes from the store and is drawn as text, never as markup. A picture that cannot be
 * loaded says so in place, in the same box.
 */
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { FEEDBACK_IMAGE_ROLES, type FeedbackImage } from "../../images.ts";
import type { FeedbackView } from "../../schema.ts";
import { Nui } from "./kitInstance.ts";
import type { PictureCache } from "./pictureCache.ts";

/**
 * The words on a figure for each role.
 */
const ROLE_WORDS: Readonly<Record<(typeof FEEDBACK_IMAGE_ROLES)[number], string>> = {
  picked: "Picked",
  before: "Before",
  after: "After",
  attached: "Attached",
};

/**
 * Where a figure's picture stands.
 */
type ShotState = "waiting" | "ready" | "failed";

/**
 * The picture that is open larger, and the button that opened it, to give focus back to.
 */
interface OpenPicture {
  readonly source: string;
  readonly alt: string;
  readonly width: number;
  readonly opener: HTMLElement | null;
}

/**
 * A style that may set custom properties, which this sheet's sizes are.
 */
type CustomStyle = CSSProperties & { [name: `--${string}`]: string };

/**
 * What a figure needs of its picture: where to watch for it, where it stands and its address.
 */
interface ShotLoad {
  readonly ref: RefObject<HTMLElement | null>;
  readonly state: ShotState;
  readonly source: string | undefined;
  readonly shown: () => void;
}

/**
 * The words that name a picture for a person using a screen reader: its alt text, or what it is.
 */
function nameOf(image: FeedbackImage): string {
  return image.alt === "" ? "picture" : image.alt;
}

/**
 * Loads a picture when its figure comes near view, once; answers where it stands and its address.
 */
function useShot(
  item: string,
  image: FeedbackImage,
  pictures: PictureCache | undefined,
): ShotLoad {
  const ref = useRef<HTMLElement>(null);
  const [source, setSource] = useState(() => pictures?.loaded(item, image.id));
  const [failed, setFailed] = useState(pictures === undefined);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const figure = ref.current;
    if (figure === null || pictures === undefined || source !== undefined) return;
    const watcher = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      watcher.disconnect();
      // A failure nobody expected goes to the page's watchdog, never out as an unhandled rejection.
      pictures.load(item, image.id).then((address) => {
        if (address === null) setFailed(true);
        else setSource(address);
      }).catch((error: unknown) => {
        setFailed(true);
        reportError(error);
      });
    }, { rootMargin: "160px" });
    watcher.observe(figure);
    return () => watcher.disconnect();
  }, [item, image.id, pictures, source]);
  const state: ShotState = failed ? "failed" : source !== undefined && drawn ? "ready" : "waiting";
  return { ref, state, source, shown: () => setDrawn(true) };
}

/**
 * One picture as a figure at its final size: a skeleton, the picture to come and its caption.
 */
function Shot(
  props: {
    readonly item: string;
    readonly image: FeedbackImage;
    readonly pictures: PictureCache | undefined;
    readonly onOpen: (picture: OpenPicture) => void;
  },
): ReactNode {
  const { item, image } = props;
  const shot = useShot(item, image, props.pictures);
  const opener = useRef<HTMLButtonElement>(null);
  const caption = image.role === "attached" ? `From ${image.by}` : ROLE_WORDS[image.role];
  const style: CustomStyle = {
    "--shot-width": `${image.width}px`,
    "--shot-ratio": `${image.width} / ${image.height}`,
  };
  return (
    <figure
      className="shot"
      data-item={item}
      data-image={image.id}
      data-state={shot.state}
      style={style}
      ref={shot.ref}
    >
      <button
        type="button"
        className="shot-open"
        ref={opener}
        aria-label={`Open larger: ${nameOf(image)}`}
        aria-disabled={shot.state === "ready" ? undefined : true}
        onClick={() => {
          if (shot.state !== "ready" || shot.source === undefined) return;
          props.onOpen({
            source: shot.source,
            alt: image.alt,
            width: image.width,
            opener: opener.current,
          });
        }}
      >
        <span className="shot-skeleton" />
        {shot.source === undefined ? null : (
          <img
            src={shot.source}
            alt={image.alt}
            width={image.width}
            height={image.height}
            decoding="async"
            onLoad={shot.shown}
          />
        )}
        <span className="shot-failed">This picture could not be loaded.</span>
      </button>
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

/**
 * A row of figures, named for a screen reader.
 */
function Group(
  props: {
    readonly name: string;
    readonly pair: boolean;
    readonly item: string;
    readonly images: readonly FeedbackImage[];
    readonly pictures: PictureCache | undefined;
    readonly onOpen: (picture: OpenPicture) => void;
  },
): ReactNode {
  return (
    <div className={props.pair ? "shots pair" : "shots"} role="group" aria-label={props.name}>
      {props.images.map((image) => (
        <Shot
          key={image.id}
          item={props.item}
          image={image}
          pictures={props.pictures}
          onOpen={props.onOpen}
        />
      ))}
    </div>
  );
}

/**
 * The picture larger, in the kit's dialog, drawn into the overlay's layer so no part of the thread
 * clips it. Escape, the Close button and a press outside close it, and focus goes back to the
 * figure that opened it.
 */
function LargerPicture(
  props: {
    readonly picture: OpenPicture;
    readonly host: Element;
    readonly onClose: () => void;
  },
): ReactNode {
  const { picture } = props;
  const hostStyle: CustomStyle = { "--shot-width": `${picture.width}px` };
  useEffect(() => {
    const opener = picture.opener;
    return () => {
      if (opener?.isConnected === true) opener.focus();
    };
  }, [picture]);
  return createPortal(
    <div
      className="lightbox-host"
      style={hostStyle}
      onKeyDown={(event) => {
        // Escape closes the picture and goes no further: the thread keeps its place.
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }}
    >
      <Nui.Dialog
        title={picture.alt === "" ? "Picture" : picture.alt}
        className="picture-dialog"
        closeLabel="Close picture"
        onClose={props.onClose}
      >
        <img className="picture-large" src={picture.source} alt={picture.alt} />
      </Nui.Dialog>
    </div>,
    props.host,
  );
}

/**
 * The pictures of `view` as figures, or nothing for an item with none. A before and an after sit
 * side by side; the others follow in the order they were added.
 */
export function Pictures(
  props: { readonly view: FeedbackView; readonly pictures: PictureCache | undefined },
): ReactNode {
  const images = props.view.images ?? [];
  const [open, setOpen] = useState<OpenPicture | null>(null);
  const holder = useRef<HTMLDivElement>(null);
  if (images.length === 0) return null;
  const before = images.find((image) => image.role === "before");
  const after = images.find((image) => image.role === "after");
  const paired = before !== undefined && after !== undefined;
  const rest = images.filter((image) => !paired || (image !== before && image !== after));
  const item = props.view.id;
  // The larger picture is drawn into the overlay's layer so nothing of the thread clips it.
  const layer = holder.current?.closest(".layer") ?? holder.current;
  return (
    <div className="pictures" ref={holder}>
      {paired
        ? (
          <Group
            name="Before and after"
            pair
            item={item}
            images={[before, after]}
            pictures={props.pictures}
            onOpen={setOpen}
          />
        )
        : null}
      {rest.length === 0 ? null : (
        <Group
          name="Pictures"
          pair={false}
          item={item}
          images={rest}
          pictures={props.pictures}
          onOpen={setOpen}
        />
      )}
      {open === null || layer === null
        ? null
        : <LargerPicture picture={open} host={layer} onClose={() => setOpen(null)} />}
    </div>
  );
}

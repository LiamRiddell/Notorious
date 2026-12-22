/// <reference lib="dom" />
/**
 * @module
 * Crop mode (#180, ADR-0124): over one image, the whole picture at 40% with the part kept at full
 * strength inside eight handles, 10 pixels square, and a crop toolbar of aspect presets, Reset,
 * Cancel and Done. A handle resizes the crop (Shift on a corner keeps its ratio, a preset keeps
 * the preset's); a drag inside slides the crop over the still picture. Enter, Done or a press
 * outside keeps the crop as one change; Escape, Cancel or Ctrl+Z leaves it as it was. The arrow
 * keys move the crop 1 board unit (10 with Shift) and Ctrl with an arrow resizes it (`cropKeys.ts`,
 * #1826). The overlay follows the camera, and the image moving under it.
 */
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { boardToScreen, type Camera, type Rect } from "@notorious/canvas";
import type { ImageAsset, ImageCrop } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import {
  CROP_HANDLES,
  CROP_PRESETS,
  type CropHandle,
  type CroppedImage,
  type CropPreset,
  dragHandle,
  minimumCrop,
  moveCrop,
  pictureBox,
  presetCrop,
  presetOf,
  presetRatio,
  shapedCrop,
  shareRatio,
  WHOLE_PICTURE,
} from "./cropGeometry.ts";
import { useTranslate } from "./language.ts";
import { OPACITY } from "@notorious/ui/motion";
import { type CropNudge, cropNudge, nudgedCrop } from "./cropKeys.ts";
import { eventOrigin, foreignEvent } from "./keyboard/eventOrigin.ts";

/**
 * A crop handle's side, in pixels.
 */
export const CROP_HANDLE_SIZE = 10;

/**
 * The strength the whole picture is drawn at behind the part kept: `opacity-dimmed`, content shown
 * but not live.
 */
export const CROP_BACKDROP_OPACITY: number = OPACITY["opacity-dimmed"];

/**
 * The gap between the picture and the crop toolbar, in pixels.
 */
const TOOLBAR_GAP = 16;

/**
 * What crop mode works on, and what it tells when it ends.
 */
export interface CropModeProps {
  readonly image: CroppedImage;
  /**
   * The picture's address once the page has read it, or null while it has not.
   */
  readonly url: string | null;
  readonly camera: Camera;
  /**
   * Keeps `rect` as the image's crop.
   */
  readonly onDone: (rect: ImageCrop) => void;
  /**
   * Leaves the crop as it was.
   */
  readonly onCancel: () => void;
}

/**
 * What a key in crop mode does: Enter keeps the crop, Escape and Ctrl+Z (Cmd+Z) leave it, and any
 * other key is the board's.
 */
export function cropKey(
  key: string,
  modifiers: { readonly ctrlKey: boolean; readonly metaKey: boolean; readonly shiftKey: boolean },
): "done" | "cancel" | null {
  if (key === "Enter") return "done";
  if (key === "Escape") return "cancel";
  const undo = (modifiers.ctrlKey || modifiers.metaKey) && !modifiers.shiftKey;
  return undo && (key === "z" || key === "Z") ? "cancel" : null;
}

/**
 * Where a handle sits on the crop's screen rectangle: its middle.
 */
export function handlePoint(handle: CropHandle, rect: Rect): { x: number; y: number } {
  const x = handle.includes("w")
    ? rect.x
    : handle.includes("e")
    ? rect.x + rect.w
    : rect.x + rect.w / 2;
  const y = handle.includes("n")
    ? rect.y
    : handle.includes("s")
    ? rect.y + rect.h
    : rect.y + rect.h / 2;
  return { x, y };
}

/**
 * The cursor over a handle.
 */
function handleCursor(handle: CropHandle): string {
  return handle === "n" || handle === "s"
    ? "ns-resize"
    : handle === "e" || handle === "w"
    ? "ew-resize"
    : handle === "nw" || handle === "se"
    ? "nwse-resize"
    : "nesw-resize";
}

/**
 * A rectangle on the board as it lies on screen now.
 */
function onScreen(camera: Camera, rect: Rect): Rect {
  const corner = boardToScreen(camera, { x: rect.x, y: rect.y });
  return { x: corner.x, y: corner.y, w: rect.w * camera.zoom, h: rect.h * camera.zoom };
}

/**
 * The part of the picture's screen box a crop keeps.
 */
export function cropOnScreen(box: Rect, rect: ImageCrop): Rect {
  return {
    x: box.x + rect.x * box.w,
    y: box.y + rect.y * box.h,
    w: rect.w * box.w,
    h: rect.h * box.h,
  };
}

/**
 * A drag under way: what it moves, where it started and the crop then.
 */
interface CropDrag {
  readonly part: CropHandle | "move";
  readonly from: { readonly x: number; readonly y: number };
  readonly start: ImageCrop;
}

/**
 * The ratio a drag keeps, as a height to width in shares: a preset's, else the crop's own when
 * Shift is held on a corner, else none.
 */
function keptRatio(
  preset: CropPreset,
  image: ImageAsset,
  drag: CropDrag,
  shiftKey: boolean,
): number | null {
  const ratio = presetRatio(preset, image);
  if (ratio !== null) return shareRatio(ratio, image);
  return shiftKey && drag.part !== "move" && drag.part.length === 2
    ? drag.start.h / drag.start.w
    : null;
}

/**
 * The ratio a preset keeps, as a height to width in shares, or null for Free.
 */
function ratioShared(preset: CropPreset, image: ImageAsset): number | null {
  const ratio = presetRatio(preset, image);
  return ratio === null ? null : shareRatio(ratio, image);
}

/**
 * Crop mode over one image.
 */
export function CropMode(props: CropModeProps): ReactNode {
  const { image, camera } = props;
  const [rect, setRect] = useState<ImageCrop>(image.image.crop ?? WHOLE_PICTURE);
  const [preset, setPreset] = useState<CropPreset>(presetOf(image.image.crop));
  const drag = useRef<CropDrag | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const box = onScreen(camera, pictureBox(image));
  const kept = cropOnScreen(box, rect);
  const done = useRef(() => {});
  // The circle is a preset's outline: the crop kept carries it while Circle is chosen (#1896).
  done.current = () => props.onDone(shapedCrop(rect, preset));
  const cancel = useRef(props.onCancel);
  cancel.current = props.onCancel;
  // The arrow keys move the crop, and with Ctrl resize it, by the step the keys give (#1826).
  const nudge = useRef((_: CropNudge) => {});
  nudge.current = (asked) =>
    setRect((now) =>
      nudgedCrop(now, asked, pictureBox(image), {
        min: minimumCrop(image.image, box),
        ratio: ratioShared(preset, image.image),
      })
    );
  useCropKeys(root, { done, cancel, nudge });
  const press = (part: CropDrag["part"]) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { part, from: { x: event.clientX, y: event.clientY }, start: rect };
  };
  const move = (event: ReactPointerEvent<HTMLElement>) => {
    const now = drag.current;
    if (now === null || box.w <= 0 || box.h <= 0) return;
    // The pointer's travel as shares of the picture, which the crop is measured in.
    const delta = {
      x: (event.clientX - now.from.x) / box.w,
      y: (event.clientY - now.from.y) / box.h,
    };
    if (now.part === "move") return setRect(moveCrop(now.start, delta));
    const min = minimumCrop(image.image, box);
    setRect(
      dragHandle(
        now.start,
        now.part,
        delta,
        min,
        keptRatio(preset, image.image, now, event.shiftKey),
      ),
    );
  };
  const release = () => {
    drag.current = null;
  };
  return (
    <div
      ref={root}
      data-crop-mode=""
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    >
      <CropPicture
        box={box}
        kept={kept}
        url={props.url}
        round={preset === "circle"}
        onPress={press("move")}
        onMove={move}
        onRelease={release}
      />
      {CROP_HANDLES.map((handle) => {
        const at = handlePoint(handle, kept);
        return (
          <div
            key={handle}
            data-crop-handle={handle}
            onPointerDown={press(handle)}
            onPointerMove={move}
            onPointerUp={release}
            onPointerCancel={release}
            style={{
              position: "absolute",
              left: at.x - CROP_HANDLE_SIZE / 2,
              top: at.y - CROP_HANDLE_SIZE / 2,
              width: CROP_HANDLE_SIZE,
              height: CROP_HANDLE_SIZE,
              boxSizing: "border-box",
              background: "var(--background)",
              border: "1px solid var(--selection)",
              cursor: handleCursor(handle),
              pointerEvents: "auto",
              touchAction: "none",
            }}
          />
        );
      })}
      <CropToolbar
        box={box}
        preset={preset}
        onPreset={(chosen) => {
          setPreset(chosen);
          setRect(presetCrop(chosen, image.image));
        }}
        onReset={() => {
          setPreset("free");
          setRect(WHOLE_PICTURE);
        }}
        onCancel={() => cancel.current()}
        onDone={() => done.current()}
      />
    </div>
  );
}

/**
 * Where the whole picture is drawn in crop mode: at `left` and `top` inside its holder, at the
 * picture's full size on screen whatever its holder's size (parity_09). The page's base styles
 * hold every picture to its holder's width (`max-width: 100%`), which squeezed the bright copy
 * into the kept part and left a band of the frame dimmed; both caps are lifted here, so the part
 * shown bright is exactly the crop frame.
 */
export function cropPictureStyle(
  box: Rect,
  left: number,
  top: number,
  opacity: number,
): CSSProperties {
  return {
    position: "absolute",
    left,
    top,
    width: box.w,
    height: box.h,
    maxWidth: "none",
    maxHeight: "none",
    opacity,
    userSelect: "none",
  };
}

/**
 * The whole picture at 40% over the board, and the part kept at full strength; a drag on either
 * slides the crop.
 */
function CropPicture(props: {
  readonly box: Rect;
  readonly kept: Rect;
  readonly url: string | null;
  /**
   * Whether the part kept is drawn as a circle (the Circle preset, #1896).
   */
  readonly round: boolean;
  readonly onPress: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onRelease: () => void;
}): ReactNode {
  const { box, kept, url } = props;
  const pointer = {
    onPointerDown: props.onPress,
    onPointerMove: props.onMove,
    onPointerUp: props.onRelease,
    onPointerCancel: props.onRelease,
  };
  const picture = (left: number, top: number, opacity: number) =>
    url === null ? null : (
      <img
        src={url}
        alt=""
        draggable={false}
        style={cropPictureStyle(box, left, top, opacity)}
      />
    );
  return (
    <>
      <div
        data-crop-picture=""
        {...pointer}
        style={{
          position: "absolute",
          left: box.x,
          top: box.y,
          width: box.w,
          height: box.h,
          background: "var(--background)",
          cursor: "move",
          pointerEvents: "auto",
          touchAction: "none",
        }}
      >
        {picture(0, 0, CROP_BACKDROP_OPACITY)}
      </div>
      <div
        data-crop-kept=""
        {...pointer}
        style={{
          position: "absolute",
          left: kept.x,
          top: kept.y,
          width: kept.w,
          height: kept.h,
          overflow: "hidden",
          boxSizing: "border-box",
          outline: "1px solid var(--selection)",
          ...(props.round ? { borderRadius: "50%" } : {}),
          cursor: "move",
          pointerEvents: "auto",
          touchAction: "none",
        }}
      >
        {picture(box.x - kept.x, box.y - kept.y, 1)}
      </div>
    </>
  );
}

/**
 * The crop toolbar, in place of the context toolbar: the presets, Reset, Cancel and Done, above
 * the picture, or below it when the window has no room above.
 */
function CropToolbar(props: {
  readonly box: Rect;
  readonly preset: CropPreset;
  readonly onPreset: (preset: CropPreset) => void;
  readonly onReset: () => void;
  readonly onCancel: () => void;
  readonly onDone: () => void;
}): ReactNode {
  const { box } = props;
  const translate = useTranslate();
  const above = box.y - TOOLBAR_GAP - 48 >= 0;
  return (
    <div
      data-crop-toolbar=""
      style={{
        position: "absolute",
        left: box.x + box.w / 2,
        top: above ? box.y - TOOLBAR_GAP : box.y + box.h + TOOLBAR_GAP,
        transform: above ? "translate(-50%, -100%)" : "translate(-50%, 0)",
        pointerEvents: "auto",
      }}
    >
      <Nui.Toolbar label={translate("crop.crop")} variant="surface" size="sm" overflow="none">
        {CROP_PRESETS.map((each) => (
          <Nui.ToolbarButton
            key={each.id}
            label={each.label}
            showLabel
            active={props.preset === each.id}
            value={each.id}
            onClick={() => props.onPreset(each.id)}
          />
        ))}
        <Nui.ToolbarSeparator />
        <Nui.ToolbarButton
          label={translate("crop.reset")}
          icon="rotate-ccw"
          onClick={props.onReset}
        />
        <Nui.ToolbarButton
          label={translate("u.cancel")}
          icon="x"
          kbd="Escape"
          onClick={props.onCancel}
        />
        <Nui.ToolbarButton
          label={translate("u.done")}
          icon="check"
          kbd="Enter"
          onClick={props.onDone}
        />
      </Nui.Toolbar>
    </div>
  );
}

/**
 * Crop mode's keys and presses, ahead of the board's: Enter keeps the crop and Escape or Ctrl+Z
 * leaves it, unless a crop toolbar button has the keyboard; a press anywhere outside crop mode
 * keeps it, and goes on to do what it does there.
 */
function useCropKeys(
  root: { readonly current: HTMLElement | null },
  keys: CropKeyActions,
): void {
  const { done, cancel, nudge } = keys;
  useEffect(() => {
    const key = cropKeyListener(root, { done, cancel, nudge });
    const press = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && root.current?.contains(target)) return;
      done.current();
    };
    globalThis.addEventListener("keydown", key, true);
    globalThis.addEventListener("pointerdown", press, true);
    return () => {
      globalThis.removeEventListener("keydown", key, true);
      globalThis.removeEventListener("pointerdown", press, true);
    };
  }, [root, done, cancel, nudge]);
}

/**
 * What crop mode's keys do, read when a key is pressed.
 */
export interface CropKeyActions {
  readonly done: { readonly current: () => void };
  readonly cancel: { readonly current: () => void };
  readonly nudge: { readonly current: (asked: CropNudge) => void };
}

/**
 * The window listener for crop mode's keys. It ignores a press that came out of a tool's shadow
 * root and reads the element the press started on, not the host the window sees (ADR-0566
 * addendum).
 */
export function cropKeyListener(
  root: { readonly current: HTMLElement | null },
  keys: CropKeyActions,
): (event: KeyboardEvent) => void {
  const { done, cancel, nudge } = keys;
  return (event: KeyboardEvent) => {
    if (foreignEvent(event)) return;
    const origin = eventOrigin(event);
    const asked = cropNudge(event.key, event);
    // An arrow on a crop toolbar button is the toolbar's, which moves among its buttons.
    const inside = origin instanceof Node && root.current?.contains(origin) === true;
    if (asked !== null && !(inside && origin instanceof HTMLButtonElement)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      nudge.current(asked);
      return;
    }
    const does = cropKey(event.key, event);
    if (does === null) return;
    // Enter on a crop toolbar button presses that button.
    if (
      does === "done" && origin instanceof HTMLButtonElement && root.current?.contains(origin)
    ) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    (does === "done" ? done : cancel).current();
  };
}

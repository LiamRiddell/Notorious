/**
 * @module
 * Draw an area on the board (#1735, design specification 4.20.2): over the canvas, with the chrome
 * hidden, the board outside the area dims under `scrim` at `opacity-dimmed`, and the area is a
 * rectangle with `selection` corner brackets, the handles of 4.13 and its size in the size pill.
 * Dragging on the dimmed board draws a new area, a handle resizes it and a drag inside moves it;
 * the arrow keys move it one dot and Shift and an arrow resize it; Tab reaches the handles and the
 * island at the area's bottom end. Enter or Export keeps the area and Escape or Back goes back to
 * the dialog (`drawAreaSession.ts`). Everything is placed in board units through the camera and
 * holds its size on screen at every zoom: the brackets, handles, pill and island never scale.
 *
 * ```mermaid
 * flowchart LR
 *   SESSION["drawAreaSession"] --> MODE["DrawAreaMode"]
 *   CAMERA["board camera"] --> MODE
 *   MODE --> SCENE["DrawAreaScene: scrim, brackets, handles, pill, island"]
 *   POINTER["drag, handle"] --> GEOMETRY["drawAreaGeometry"]
 *   KEYS["arrows, Enter, Escape, Tab"] --> GEOMETRY
 *   GEOMETRY --> SESSION
 * ```
 */
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  type Camera,
  type Handle,
  handlePoints,
  type Point,
  type Rect,
  shownHandles,
} from "@notorious/canvas";
import { AREA_DIM_CLASS, SIZE, SPACING } from "@notorious/ui";
import { motionPolicy } from "@notorious/ui/motion";
import { Nui } from "@notorious/ui/kit";
import {
  anchorWithin,
  areaAfterNudge,
  type AreaDrag,
  type AreaGrip,
  areaOfDrag,
  areaOnScreen,
  cursorOfGrip,
  gripAt,
  nudgeOfKey,
  placeBelow,
  startDrag,
} from "./drawAreaGeometry.ts";
import {
  confirmDrawArea,
  type DrawingArea,
  leaveDrawArea,
  setDrawnArea,
  useDrawAreaStore,
} from "./drawAreaSession.ts";
import { type AreaRect, validArea } from "./exportOptions.ts";
import { prefersReducedMotion } from "./foldMotion.ts";
import { ISLAND_CLASSES } from "./islandClasses.ts";
import { eventOrigin, foreignEvent } from "./keyboard/eventOrigin.ts";
import { formatsFor, useTranslate } from "./language.ts";
import { useLeaving } from "./menuExit.ts";
import { useBoardStore } from "./store/boardStore.ts";
import { WithMessages } from "./withMessages.tsx";

/**
 * The four corners of the area, where the brackets sit, by compass point.
 */
const CORNERS = Object.freeze(["nw", "ne", "se", "sw"] as const);

/**
 * What the scene draws, and what it tells when a part of it is pressed.
 */
export interface DrawAreaSceneProps {
  /**
   * The area on the board, for its size in the pill, or null while none is drawn.
   */
  readonly area: AreaRect | null;
  /**
   * The area as it lies on screen now, or null while none is drawn.
   */
  readonly onScreen: Rect | null;
  /**
   * How big the overlay is on screen, in pixels.
   */
  readonly view: { readonly w: number; readonly h: number };
  /**
   * Whether the scrim and the parts are shown: false before the first frame and while leaving, so
   * they fade over their durations.
   */
  readonly shown: boolean;
  /**
   * Whether the overlay is leaving: its parts fade out on `ease-exit` and take no press.
   */
  readonly leaving: boolean;
  /**
   * The handle under the pointer, and the grip being dragged, which look as 4.13 says.
   */
  readonly hover: AreaGrip | null;
  readonly pressed: AreaGrip | "new" | null;
  readonly onBack: () => void;
  readonly onExport: () => void;
  /**
   * The size a screen reader is told, set once the pointer is let go or a key press settles, so
   * it is not read at every frame of a drag; empty before any. The pill itself stays live.
   */
  readonly announcement?: string;
  /**
   * The id of the text that describes the keys of the area, which the area's Tab stop points at.
   */
  readonly helpId?: string;
  /**
   * Whether Enter was pressed with no area drawn: the hint then asks for one, in the selection's
   * color, and the live region says it.
   */
  readonly needed?: boolean;
}

/**
 * The corner bracket of `corner`: an L of `stroke-emphasis` in `selection` at the area's corner,
 * outside its edge, as long as `hit-target-min` or half the area's shortest side.
 */
function bracketStyle(corner: (typeof CORNERS)[number], area: Rect): CSSProperties {
  const arm = `min(var(--hit-target-min), ${Math.min(area.w, area.h) / 2}px)`;
  const stroke = "var(--stroke-emphasis)";
  const line = `${stroke} solid var(--selection)`;
  const north = corner.startsWith("n");
  const west = corner.endsWith("w");
  const left = west ? `${area.x}px - ${stroke}` : `${area.x + area.w}px + ${stroke} - ${arm}`;
  const top = north ? `${area.y}px - ${stroke}` : `${area.y + area.h}px + ${stroke} - ${arm}`;
  return {
    left: `calc(${left})`,
    top: `calc(${top})`,
    width: arm,
    height: arm,
    [north ? "borderTop" : "borderBottom"]: line,
    [west ? "borderLeft" : "borderRight"]: line,
  };
}

/**
 * The part of the board outside the area dimmed: a box the size of the area (or none) drawn by the
 * kit's `nui-area-dim` class (`areaDim.ts`): `area-dim` as a shadow over the rest of the overlay
 * and `area-lift` inside it, which a dark board needs, since a shade alone has nothing to darken.
 * The tokens are at full strength and the box fades with its opacity, 0 to 1 once shown.
 */
function Scrim(props: { readonly onScreen: Rect | null; readonly shown: boolean }): ReactNode {
  const { onScreen } = props;
  const box: CSSProperties = onScreen === null
    ? { left: "50%", top: "50%", width: 0, height: 0 }
    : { left: onScreen.x, top: onScreen.y, width: onScreen.w, height: onScreen.h };
  return (
    <div
      aria-hidden="true"
      data-draw-scrim=""
      className={`${AREA_DIM_CLASS} pointer-events-none absolute transition-opacity duration-[var(--duration-base)] ease-[var(--ease-standard)] motion-reduce:transition-none`}
      style={{ ...box, opacity: props.shown ? 1 : 0 }}
    />
  );
}

/**
 * The area's edge and its four corner brackets.
 */
function Brackets(props: { readonly onScreen: Rect }): ReactNode {
  const { onScreen } = props;
  return (
    <>
      <div
        aria-hidden="true"
        data-draw-rect=""
        className="pointer-events-none absolute"
        style={{
          left: onScreen.x,
          top: onScreen.y,
          width: onScreen.w,
          height: onScreen.h,
          outline: "var(--stroke-hairline) solid var(--selection)",
        }}
      />
      {CORNERS.map((corner) => (
        <span
          key={corner}
          aria-hidden="true"
          data-draw-bracket={corner}
          className="pointer-events-none absolute box-border"
          style={bracketStyle(corner, onScreen)}
        />
      ))}
    </>
  );
}

/**
 * One handle: a circle of `handle-size` in `selection-handle` with a `handle-stroke` edge and
 * `handle-shadow`, growing to `handle-size-hover` under the pointer, filled `selection-soft` while
 * dragged. A handle is for the pointer alone, so it is hidden from a screen reader and is no Tab
 * stop: the keyboard has one stop on the whole area (`AreaStop`), where the arrows act. The pointer
 * is read on the overlay, so the handle takes none.
 */
function HandleDot(
  props: {
    readonly handle: Handle;
    readonly at: Point;
    readonly hovered: boolean;
    readonly pressed: boolean;
  },
): ReactNode {
  // Reduced motion keeps the colors of a state and drops the growth.
  const grown = (props.hovered || props.pressed) && !prefersReducedMotion();
  const size = grown ? "var(--handle-size-hover)" : "var(--handle-size)";
  return (
    <span
      aria-hidden="true"
      data-draw-handle={props.handle}
      className="pointer-events-none absolute box-border rounded-full p-0 transition-[width,height,border-color,background-color] duration-[var(--duration-fast)] ease-[var(--ease-standard)] motion-reduce:transition-none"
      style={{
        left: props.at.x,
        top: props.at.y,
        width: size,
        height: size,
        transform: "translate(-50%, -50%)",
        background: props.pressed ? "var(--selection-soft)" : "var(--selection-handle)",
        border: `var(--stroke-hairline) solid ${
          props.hovered || props.pressed ? "var(--selection)" : "var(--handle-stroke)"
        }`,
        boxShadow: "0 var(--space-0-5) var(--space-1) var(--handle-shadow)",
      }}
    />
  );
}

/**
 * The one Tab stop on the area, over the rectangle: a group named with its size ("Area, 200 by
 * 100"), described by the keys that act on it (the arrows move the whole area, Shift and an arrow
 * resize it, Enter exports, Escape goes back). It draws only the kit's focus ring, shown for the
 * keyboard alone.
 */
function AreaStop(
  props: { readonly area: AreaRect; readonly onScreen: Rect; readonly describedBy: string },
): ReactNode {
  const translate = useTranslate();
  return (
    <div
      role="group"
      tabIndex={0}
      data-draw-stop=""
      aria-label={translate("exportDialog.draw.areaLabel", {
        width: formatsFor().number(props.area.w),
        height: formatsFor().number(props.area.h),
      })}
      aria-describedby={props.describedBy}
      className="nui-focus pointer-events-none absolute"
      style={{
        left: props.onScreen.x,
        top: props.onScreen.y,
        width: props.onScreen.w,
        height: props.onScreen.h,
      }}
    />
  );
}

/**
 * The words for an area's size, the numbers formatted and never the area's own text.
 */
function sizeWords(
  translate: ReturnType<typeof useTranslate>,
  area: AreaRect,
): string {
  return translate("exportDialog.draw.size", {
    width: formatsFor().number(area.w),
    height: formatsFor().number(area.h),
  });
}

/**
 * The area's size in board units, in the size pill: `chip-sm` high in `text-caption` on `selection`
 * with `selection-foreground`. It follows every frame of a drag, so it is hidden from a screen
 * reader, which hears the size from the live region once the area settles. The area is whole
 * units, so the pill shows exactly the size the export has at 100%.
 */
function SizePill(props: { readonly area: AreaRect; readonly style: CSSProperties }): ReactNode {
  const translate = useTranslate();
  return (
    <div
      aria-hidden="true"
      data-draw-size=""
      className="pointer-events-none absolute flex items-center rounded-full px-[var(--space-2)] text-caption font-medium whitespace-nowrap"
      style={{
        ...props.style,
        height: "var(--chip-sm)",
        background: "var(--selection)",
        color: "var(--selection-foreground)",
      }}
    >
      {sizeWords(translate, props.area)}
    </div>
  );
}

/**
 * The island at the area's bottom end: Back and Export, `control-lg` buttons in an island of
 * `control-xl` height on the floating material.
 */
function AreaIsland(
  props: {
    readonly style: CSSProperties;
    readonly onBack: () => void;
    readonly onExport: () => void;
  },
): ReactNode {
  const translate = useTranslate();
  return (
    <div
      role="group"
      aria-label={translate("exportDialog.draw.island")}
      data-draw-island=""
      className={`${ISLAND_CLASSES} pointer-events-auto absolute`}
      style={props.style}
    >
      <Nui.Button
        variant="ghost"
        size="lg"
        title={translate("exportDialog.draw.backKeeps")}
        onClick={props.onBack}
      >
        {translate("exportDialog.draw.back")}
      </Nui.Button>
      <Nui.Button size="lg" onClick={props.onExport}>
        {translate("exportDialog.submit")}
      </Nui.Button>
    </div>
  );
}

/**
 * What the overlay says while no area is drawn: how to draw one, and Back for a pointer.
 */
function HintIsland(
  props: { readonly onBack: () => void; readonly needed: boolean },
): ReactNode {
  const translate = useTranslate();
  return (
    <div
      role="group"
      aria-label={translate("exportDialog.draw.region")}
      data-draw-island=""
      data-draw-hint=""
      data-draw-needed={props.needed ? "" : undefined}
      className={`${ISLAND_CLASSES} pointer-events-auto absolute top-[var(--chrome-inset)] left-1/2 -translate-x-1/2`}
      style={props.needed
        ? { outline: "var(--stroke-emphasis) solid var(--selection)", outlineOffset: 0 }
        : undefined}
    >
      <p
        className={`px-[var(--space-2)] text-small whitespace-nowrap ${
          props.needed ? "font-medium" : ""
        }`}
      >
        {translate(props.needed ? "exportDialog.draw.needArea" : "exportDialog.draw.hint")}
      </p>
      <Nui.Button variant="ghost" size="lg" onClick={props.onBack}>
        {translate("exportDialog.draw.back")}
      </Nui.Button>
    </div>
  );
}

/**
 * The parts that sit on the dimmed board once an area is drawn: edge, brackets, handles, the pill
 * and the island, the pill and island stacked under the area (over it when there is no room).
 */
function AreaParts(
  props: DrawAreaSceneProps & { readonly onScreen: Rect; readonly area: AreaRect },
): ReactNode {
  const { onScreen, view } = props;
  const gap = SPACING["space-2"];
  const pill = SIZE["chip-sm"];
  const top = placeBelow(onScreen, view.h, pill + gap + SIZE["island-size"], gap);
  const handles = shownHandles(onScreen, 1);
  return (
    <>
      <Brackets onScreen={onScreen} />
      <AreaStop area={props.area} onScreen={onScreen} describedBy={props.helpId ?? ""} />
      {handlePoints(onScreen).filter((point) => handles.has(point.handle)).map((point) => (
        <HandleDot
          key={point.handle}
          handle={point.handle}
          at={point}
          hovered={props.hover === point.handle}
          pressed={props.pressed === point.handle}
        />
      ))}
      <SizePill
        area={props.area}
        style={{
          left: anchorWithin(onScreen.x + onScreen.w / 2, view.w),
          top,
          transform: "translateX(-50%)",
        }}
      />
      <AreaIsland
        style={{
          left: anchorWithin(onScreen.x + onScreen.w, view.w),
          top: top + pill + gap,
          transform: "translateX(-100%)",
        }}
        onBack={props.onBack}
        onExport={props.onExport}
      />
    </>
  );
}

/**
 * The overlay's markup, from what is known: the scrim, and over it the brackets, handles, size
 * pill and island, or the hint while no area is drawn. It reads no store and takes no key, so a
 * story or a test draws any state of it.
 */
export function DrawAreaScene(props: DrawAreaSceneProps): ReactNode {
  const { area, onScreen } = props;
  // An area that is not one the export may take is shown as none, never with its numbers.
  const drawn = area !== null && onScreen !== null && validArea(area);
  return (
    <>
      <Scrim onScreen={onScreen} shown={props.shown} />
      <div role="status" data-draw-announcement="" className="sr-only">
        {props.announcement ?? ""}
      </div>
      <div
        data-draw-parts=""
        className={`pointer-events-none absolute inset-0 transition-opacity duration-[var(--duration-swap)] motion-reduce:transition-none ${
          props.leaving ? "ease-[var(--ease-exit)]" : "ease-[var(--ease-standard)]"
        }`}
        style={{ opacity: props.shown ? 1 : 0 }}
      >
        {drawn
          ? <AreaParts {...props} area={area} onScreen={onScreen} />
          : <HintIsland onBack={props.onBack} needed={props.needed === true} />}
      </div>
    </>
  );
}

/**
 * Keeps the area's size on screen: the overlay's size in pixels, measured as it mounts and as it
 * is resized.
 */
function useViewSize(
  root: RefObject<HTMLElement | null>,
): { readonly w: number; readonly h: number } {
  const [view, setView] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const element = root.current;
    if (element === null) return;
    const measure = () => setView({ w: element.clientWidth, h: element.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);
  return view;
}

/**
 * Stops a key from reaching anything else: the board's own keys, and the dialog under it.
 */
function claim(event: KeyboardEvent): void {
  event.preventDefault();
  event.stopImmediatePropagation();
}

/**
 * What Tab visits in the overlay, in the order it sits: the one stop on the area, then Back and
 * Export. The handles are for the pointer and are no stop.
 */
function tabStops(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>("[data-draw-stop], button:not([disabled])")];
}

/**
 * Keeps Tab inside the overlay: from the last stop it goes to the first and Shift+Tab the other
 * way round, so the keyboard never falls out onto a board that is hidden.
 */
function wrapTab(event: KeyboardEvent, root: HTMLElement): void {
  const stops = tabStops(root);
  const first = stops.at(0);
  const last = stops.at(-1);
  if (first === undefined || last === undefined) return claim(event);
  const here = eventOrigin(event);
  if (event.shiftKey && (here === first || here === root)) {
    claim(event);
    last.focus();
  } else if (!event.shiftKey && here === last) {
    claim(event);
    first.focus();
  }
}

/**
 * What the key handler reads each time: the area, the camera and the overlay's size.
 */
export interface DrawAreaNow {
  area: AreaRect | null;
  camera: Camera;
  view: { readonly w: number; readonly h: number };
  /**
   * What Enter does with no area drawn: asks for one, in sight and aloud.
   */
  needArea: () => void;
}

/**
 * The overlay's keys, ahead of the board's while it is open: Enter keeps the area (unless a button
 * of the island has the keyboard, which presses it), Escape goes back, an arrow moves the area one
 * dot or with Shift resizes it, drawing the default area first when none is drawn, and Tab stays
 * inside. Any other key is left alone.
 */
function useDrawAreaKeys(
  root: RefObject<HTMLElement | null>,
  now: { readonly current: DrawAreaNow },
  active: boolean,
): void {
  useEffect(() => {
    if (!active) return;
    const key = drawAreaKeyListener(root, now);
    globalThis.addEventListener("keydown", key, true);
    return () => globalThis.removeEventListener("keydown", key, true);
  }, [root, now, active]);
}

/**
 * The window listener for the overlay's keys. It ignores a press that came out of a tool's shadow
 * root and reads the element the press started on, not the host the window sees (ADR-0566
 * addendum).
 */
export function drawAreaKeyListener(
  root: RefObject<HTMLElement | null>,
  now: { readonly current: DrawAreaNow },
): (event: KeyboardEvent) => void {
  return (event: KeyboardEvent) => {
    if (event.isComposing || foreignEvent(event)) return;
    const { area, camera, view } = now.current;
    const target = eventOrigin(event);
    const island = target instanceof Element && target.closest("[data-draw-island]") !== null;
    if (event.key === "Escape") {
      claim(event);
      return leaveDrawArea();
    }
    if (event.key === "Enter" && !(island && target instanceof HTMLButtonElement)) {
      claim(event);
      if (!confirmDrawArea()) now.current.needArea();
      return;
    }
    const nudge = nudgeOfKey(event.key, event);
    if (nudge !== null) {
      claim(event);
      const next = areaAfterNudge(area, nudge, view, camera);
      if (next !== null) setDrawnArea(next);
    } else if (event.key === "Tab" && root.current !== null) wrapTab(event, root.current);
  };
}

/**
 * Where a pointer is on the overlay, in pixels from its corner.
 */
function pointInRoot(
  root: RefObject<HTMLElement | null>,
  client: { readonly clientX: number; readonly clientY: number },
): Point {
  const box = root.current?.getBoundingClientRect();
  return { x: client.clientX - (box?.left ?? 0), y: client.clientY - (box?.top ?? 0) };
}

/**
 * The overlay's pointer: where a press begins a drag, where it goes, and which grip is under the
 * pointer for the cursor and the handle's look. A drag is followed on the window, so it carries on
 * past the overlay's edge and ends wherever the button is let go, and it is ended with the overlay.
 */
function useDrawAreaPointer(
  root: RefObject<HTMLElement | null>,
  now: { readonly current: DrawAreaNow },
  active: boolean,
) {
  const stop = useRef<(() => void) | null>(null);
  const [hover, setHover] = useState<AreaGrip | null>(null);
  const [pressed, setPressed] = useState<AreaGrip | "new" | null>(null);
  useEffect(() => () => stop.current?.(), []);
  const follow = (begun: AreaDrag) => {
    const move = (event: PointerEvent) => {
      const next = areaOfDrag(begun, pointInRoot(root, event), now.current.camera);
      if (next !== null) setDrawnArea(next);
    };
    const end = () => {
      globalThis.removeEventListener("pointermove", move);
      globalThis.removeEventListener("pointerup", end);
      globalThis.removeEventListener("pointercancel", end);
      stop.current = null;
      setPressed(null);
    };
    globalThis.addEventListener("pointermove", move);
    globalThis.addEventListener("pointerup", end);
    globalThis.addEventListener("pointercancel", end);
    stop.current = end;
  };
  const press = (event: ReactPointerEvent<HTMLElement>) => {
    const target = event.target;
    // The island's buttons are pressed as buttons; a press elsewhere on the board is the area's.
    if (!active || event.button !== 0 || !(target instanceof Element)) return;
    if (target.closest("[data-draw-island]") !== null || stop.current !== null) return;
    const { area, camera } = now.current;
    const begun = startDrag(pointInRoot(root, event), area, camera);
    if (begun === null) return;
    event.preventDefault();
    setPressed(begun.grip);
    follow(begun);
  };
  const hoverOver = (event: ReactPointerEvent<HTMLElement>) => {
    if (stop.current !== null) return;
    const { area, camera } = now.current;
    const onScreen = area === null ? null : areaOnScreen(camera, area);
    setHover(onScreen === null ? null : gripAt(onScreen, pointInRoot(root, event)));
  };
  const leave = () => setHover(null);
  return {
    hover,
    pressed,
    handlers: { onPointerDown: press, onPointerMove: hoverOver, onPointerLeave: leave },
  };
}

/**
 * Whether the person asked for less motion, read again when the preference changes, so a change
 * made while the overlay is open takes hold at once.
 */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => prefersReducedMotion());
  useEffect(() => motionPolicy.subscribe(() => setReduced(prefersReducedMotion())), []);
  return reduced;
}

/**
 * How long the ask for an area stays in sight after Enter with none drawn.
 */
const NEED_AREA_MS = 3_000;

/**
 * Whether Enter was just pressed with no area drawn, and the function that says so for a moment.
 */
function useNeedArea(): readonly [boolean, () => void] {
  const [needed, setNeeded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);
  const ask = useRef(() => {
    setNeeded(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setNeeded(false), NEED_AREA_MS);
  });
  return [needed, ask.current];
}

/**
 * Lets the wheel and a middle drag over the overlay move the board as over the canvas, so the
 * person can bring the part they want into view while drawing. The area is in board units, so it
 * stays where it is on the board as the camera moves.
 */
function useBoardWheel(
  root: RefObject<HTMLElement | null>,
  listenToSurface: ((element: HTMLElement) => () => void) | undefined,
): void {
  useEffect(() => {
    const element = root.current;
    if (element === null || listenToSurface === undefined) return;
    return listenToSurface(element);
  }, [root, listenToSurface]);
}

/**
 * How long the area must hold still before a screen reader is told its size: a run of key
 * presses is read once, after the last.
 */
const ANNOUNCE_AFTER_MS = 400;

/**
 * The size a screen reader hears: the area's size once it has held still for a moment and no
 * pointer is dragging it, so a drag is read once, when it is let go, and not at every frame.
 */
function useAnnouncement(area: AreaRect | null, dragging: boolean): string {
  const translate = useTranslate();
  const [heard, setHeard] = useState("");
  const words = area !== null && validArea(area) ? sizeWords(translate, area) : "";
  useEffect(() => {
    if (dragging) return;
    const timer = setTimeout(() => setHeard(words), ANNOUNCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [words, dragging]);
  return heard;
}

/**
 * The overlay for a session at a camera: it measures itself, takes the keyboard and the pointer,
 * and draws the scene.
 */
function DrawAreaView(
  props: {
    readonly session: DrawingArea;
    readonly camera: Camera;
    readonly leaving: boolean;
    readonly listenToSurface?: (element: HTMLElement) => () => void;
  },
): ReactNode {
  const { session, camera, leaving } = props;
  const translate = useTranslate();
  const root = useRef<HTMLDivElement>(null);
  const helpId = useId();
  const view = useViewSize(root);
  const [needed, askForArea] = useNeedArea();
  const now = useRef<DrawAreaNow>({ area: session.area, camera, view, needArea: askForArea });
  now.current = { area: session.area, camera, view, needArea: askForArea };
  const { hover, pressed, handlers } = useDrawAreaPointer(root, now, !leaving);
  useDrawAreaKeys(root, now, !leaving);
  useBoardWheel(root, props.listenToSurface);
  const settled = useAnnouncement(session.area, pressed !== null);
  const announcement = needed ? translate("exportDialog.draw.needArea") : settled;
  // The scrim and the parts fade in after the first frame, or at once under reduced motion.
  const reduced = useReducedMotion();
  const [entered, setEntered] = useState(reduced);
  useEffect(() => {
    if (entered) return;
    if (reduced) return setEntered(true);
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [entered, reduced]);
  // The keyboard is the overlay's from the first frame, so Tab starts at the first handle.
  useEffect(() => root.current?.focus({ preventScroll: true }), []);
  const onScreen = session.area === null ? null : areaOnScreen(camera, session.area);
  const grip = pressed === "new" ? null : pressed ?? hover;
  return (
    <div
      ref={root}
      role="region"
      tabIndex={-1}
      aria-label={translate("exportDialog.draw.region")}
      aria-describedby={helpId}
      data-draw-area=""
      {...(leaving ? { "data-draw-leaving": "", inert: true } : {})}
      className="absolute inset-0 z-[var(--z-panel)] overflow-hidden outline-none"
      style={{
        cursor: cursorOfGrip(grip),
        touchAction: "none",
        pointerEvents: leaving ? "none" : "auto",
      }}
      // A right press does nothing here: the board's menu is not for a dimmed board.
      onContextMenu={(event) => event.preventDefault()}
      {...handlers}
    >
      <span id={helpId} className="sr-only">{translate("exportDialog.draw.help")}</span>
      <DrawAreaScene
        area={session.area}
        onScreen={onScreen}
        view={view}
        shown={entered && !leaving}
        leaving={leaving}
        hover={hover}
        pressed={pressed}
        announcement={announcement}
        helpId={helpId}
        needed={needed}
        onBack={leaveDrawArea}
        onExport={() => void confirmDrawArea()}
      />
    </div>
  );
}

/**
 * The overlay over the board while the Export dialog has stepped aside to draw an area: nothing
 * with no session; it leaves over one beat, with `duration-swap` on `ease-exit`, as the session
 * ends, and at once under reduced motion.
 */
export function DrawAreaMode(
  props: { readonly listenToSurface?: (element: HTMLElement) => () => void },
): ReactNode {
  const active = useDrawAreaStore((state) => state.active);
  const camera = useBoardStore((state) => state.camera);
  const held = useLeaving(active);
  if (held.shown === null || camera === null) return null;
  return (
    <WithMessages slice="exportDialog">
      <DrawAreaView
        session={held.shown}
        camera={camera}
        leaving={held.leaving}
        listenToSurface={props.listenToSurface}
      />
    </WithMessages>
  );
}

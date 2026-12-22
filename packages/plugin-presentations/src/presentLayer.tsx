/**
 * @module
 * What the board shows while its frames are presented (#235, ADR-0258). `PresentLayer` covers the
 * board: a cover in the board's color with a hole where the slide's frame is, so nothing outside
 * the frame is drawn, a slide counter at the bottom middle, a thin progress bar along the bottom
 * edge and a small Stop button at the top end. A click steps on, unless it is on a block that links
 * somewhere (#1253), which it follows, and a right click steps back; the
 * keys are the dispatcher's (`presentKey`). The layer asks the window to go full screen, and
 * leaves the presentation when the window leaves it, so Escape leaves in one press. It refits
 * the slide when the board's size changes. Each action runs a registered view command.
 */
import { memo, type ReactNode, useEffect, useRef } from "react";
import { Nui } from "@notorious/ui/kit";
import { fallbackWhenExpected, ignoreExpected } from "@notorious/validation/errors";
import { type LinkedAt, type PageCall, type PresentingViewProps } from "@notorious/app/plugin";
import { useTranslate } from "./presentationsWords.ts";
import { presentClickOf, type PresentView, progressOf } from "./presentation.ts";
import { SLIDE_SHOWN, useSlideShown } from "./slideShown.ts";

/**
 * The counter's words for a slide: its place among the slides, counting from 1.
 */
export function counterText(index: number, total: number): string {
  return `${index + 1} / ${total}`;
}

/**
 * Asks the window to go full screen; answers whether it did. A window that refuses (no gesture,
 * a shell without it) stays as it is, still presenting.
 */
async function enterFullScreen(): Promise<boolean> {
  const root = globalThis.document?.documentElement;
  if (root === undefined || typeof root.requestFullscreen !== "function") return false;
  try {
    await root.requestFullscreen();
    return true;
  } catch (error) {
    // The page refused full screen (no press, or a shell without it): it presents in the window.
    // Chromium refuses with a TypeError, other browsers with a DOMException.
    ignoreExpected(error, DOMException, TypeError);
    return false;
  }
}

/**
 * Goes full screen while mounted and runs `leave` when the window leaves full screen by itself
 * (Escape in a browser's full screen is the browser's, not a key the page sees).
 */
function useFullScreen(leave: () => void): void {
  const latest = useRef(leave);
  latest.current = leave;
  useEffect(() => {
    let entered = false;
    const onChange = () => {
      if (entered && globalThis.document.fullscreenElement === null) latest.current();
    };
    globalThis.document?.addEventListener("fullscreenchange", onChange);
    void enterFullScreen().then((did) => {
      entered = did;
    });
    return () => {
      globalThis.document?.removeEventListener("fullscreenchange", onChange);
      entered = false;
      if (globalThis.document?.fullscreenElement) {
        void globalThis.document.exitFullscreen().catch((error) =>
          fallbackWhenExpected(error, undefined, DOMException, TypeError)
        );
      }
    };
  }, []);
}

/**
 * Fits the slide again when the board's size changes, once the board has laid out at its new size.
 */
function useRefit(layer: React.RefObject<HTMLDivElement | null>, refit: () => void): void {
  const latest = useRef(refit);
  latest.current = refit;
  useEffect(() => {
    const element = layer.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    let first = true;
    let frame = 0;
    const watch = new ResizeObserver(() => {
      if (first) {
        first = false;
        return;
      }
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => latest.current());
    });
    watch.observe(element);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
    };
  }, [layer]);
}

/**
 * The presentation's layer over the board, drawn by the board in place of its chrome while the
 * board is presented (`PagePlugin.presentingViews`); nothing while no slide is on screen.
 */
export const PresentLayer = memo(function PresentLayer(props: PresentingViewProps): ReactNode {
  const view = useSlideShown();
  return view === null ? null : (
    <OpenPresentLayer
      view={view}
      run={props.run}
      {...(props.linkedAt === undefined ? {} : { linkedAt: props.linkedAt })}
    />
  );
});

/**
 * The layer while the frames are presented, on the slide `view`: mounting it asks for full
 * screen, unmounting gives it back.
 */
export function OpenPresentLayer(
  props: {
    readonly view: PresentView;
    readonly run: (call: PageCall) => void;
    readonly linkedAt?: LinkedAt;
  },
): ReactNode {
  const { view, run, linkedAt } = props;
  const translate = useTranslate();
  const layer = useRef<HTMLDivElement>(null);
  const leave = () => run({ command: "app.present.leave", input: {} });
  useFullScreen(leave);
  useRefit(layer, () => {
    const now = SLIDE_SHOWN.shown;
    if (now !== null) run({ command: "app.present.go_to", input: { slide: now.index + 1 } });
  });
  const { hole, index, total } = view;
  return (
    <div
      ref={layer}
      role="region"
      aria-roledescription={translate("pres.role")}
      aria-label={translate("pres.presentation")}
      data-presentation=""
      data-slide={index + 1}
      data-slides={total}
      className="absolute inset-0 z-[var(--z-overlay)] cursor-pointer overflow-hidden select-none"
      onClick={(event) => {
        // A click on a linked block inside the slide follows its link; any other click steps on.
        const box = event.currentTarget.getBoundingClientRect();
        const point = { x: event.clientX - box.left, y: event.clientY - box.top };
        const held = { shift: event.shiftKey, alt: event.altKey };
        const click = presentClickOf(point, hole, (at) => linkedAt?.(at, held));
        if (click.kind === "follow") {
          run({ command: "app.link.follow", input: { block: click.block } });
        } else run({ command: "app.present.next", input: {} });
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        run({ command: "app.present.previous", input: {} });
      }}
    >
      <div
        aria-hidden="true"
        data-presentation-cover=""
        className="pointer-events-none absolute"
        style={{
          left: hole.x,
          top: hole.y,
          width: hole.w,
          height: hole.h,
          boxShadow: "0 0 0 100vmax var(--canvas)",
        }}
      />
      <div className="absolute top-[var(--chrome-inset)] end-[var(--chrome-inset)] opacity-[var(--opacity-dimmed)] hover:opacity-100 focus-within:opacity-100">
        <Nui.Button
          variant="ghost"
          size="icon-sm"
          icon="x"
          label={translate("pres.stop")}
          onClick={(event) => {
            event.stopPropagation();
            leave();
          }}
        />
      </div>
      <output
        data-presentation-counter=""
        aria-live="polite"
        aria-label={translate("pres.slide", { index: index + 1, total, title: view.title })}
        data-shape="pill"
        className="nui-float pointer-events-none absolute bottom-[var(--space-4)] left-1/2 -translate-x-1/2 px-[var(--space-3)] py-[var(--space-1)] text-small text-popover-foreground"
      >
        {counterText(index, total)}
      </output>
      <div
        role="progressbar"
        aria-label={translate("pres.progress")}
        aria-valuemin={1}
        aria-valuemax={total}
        aria-valuenow={index + 1}
        data-presentation-progress=""
        className="pointer-events-none absolute inset-x-0 bottom-0 h-[calc(var(--space-unit)*1)] bg-border"
      >
        <div
          className="h-full bg-primary"
          style={{ width: `${progressOf(index, total) * 100}%` }}
        />
      </div>
    </div>
  );
}

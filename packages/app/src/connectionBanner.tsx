/**
 * @module
 * The banner of a lost connection (design specification §4.10.2, ADR-0319): between the title bar
 * and the workspace, never over it, so it pushes the board down by its own height as it slides in
 * and back as it slides out (`connectionSlide.ts`). It says first that the person's work is safe,
 * which the vault guarantees (every change is kept before it counts), then only what is true of
 * the loss (`connectionState.ts`): the core restarting, the page's connection to it lost, or sync
 * unable to reach its storage. A Reload action is offered only where a reload does something real,
 * when the core stopped answering. It sits in one persistent polite live region, so a screen reader
 * hears each banner as it comes and when its words change, and it goes by itself when the
 * connection is back.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["coreConnected, coreRestarting, app.storage"] --> LOSS["connectionLoss"]
 *   LOSS --> PRESENCE["BannerPresence: draw, slide, remove"]
 *   PRESENCE --> LIVE["live region: Nui.Banner placement=workspace"]
 *   PRESENCE --> PUSH["the workspace after it slides with it"]
 * ```
 */
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Nui } from "@notorious/ui/kit";
import { motionPolicy } from "@notorious/ui/motion";
import { type ConnectionLoss, connectionLoss } from "./connectionState.ts";
import { BannerPresence, type SlideParts } from "./connectionSlide.ts";
import { type Translate, useTranslate } from "./language.ts";
import { useCoreRestarting } from "./coreRestarting.ts";
import { useAppStore } from "./store/appStore.ts";
import { inVaultMessages } from "./vaultMessages.tsx";

/**
 * The words of one loss: the line that the work is safe, what happened, and the action, if any.
 */
export interface ConnectionWords {
  readonly title: string;
  readonly description: string;
  readonly action: string | null;
}

/**
 * The words for `loss`. The title is always that the work is safe; the description says only what
 * is true: what was lost and what the app does about it on its own.
 */
export function connectionWords(loss: ConnectionLoss, say: Translate): ConnectionWords {
  const title = say("connection.title");
  switch (loss) {
    case "restarting":
      return { title, description: say("connection.restarting"), action: null };
    case "core":
      return { title, description: say("connection.core"), action: say("connection.reload") };
    case "sync":
      return { title, description: say("connection.sync"), action: null };
  }
}

/**
 * The kit icon of each loss.
 */
const ICONS: Readonly<Record<ConnectionLoss, string | boolean>> = {
  restarting: true,
  core: "lock",
  sync: "cloud-off",
};

/**
 * Whether `element` is in the window's flow, so it is pushed with the workspace: a fixed or
 * absolute part (a menu, a toast stack, a lane) stays where it is.
 */
function inFlow(element: Element): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  const style = getComputedStyle(element);
  return style.display !== "none" && style.position !== "fixed" && style.position !== "absolute";
}

/**
 * The parts a slide moves: the banner inside its clip, what follows the clip in the window, and
 * the clip's height.
 */
export function slidePartsOf(clip: HTMLElement | null): SlideParts | null {
  const banner = clip?.firstElementChild ?? null;
  if (clip === null || !(banner instanceof HTMLElement)) return null;
  const pushed: HTMLElement[] = [];
  for (let next = clip.nextElementSibling; next !== null; next = next.nextElementSibling) {
    if (inFlow(next)) pushed.push(next);
  }
  return { banner, pushed, height: clip.offsetHeight };
}

/**
 * The banner for `loss` (nothing for null), drawn once the vault messages are in.
 */
export function ConnectionBanner(
  props: { readonly loss: ConnectionLoss | null; readonly onReload: () => void },
): ReactNode {
  return <ConnectionBannerShell {...props} />;
}

/**
 * The banner's shell, in the vault messages.
 */
const ConnectionBannerShell = inVaultMessages(ConnectionBannerBody);

/**
 * The persistent live region with the banner in it while one is drawn.
 */
function ConnectionBannerBody(
  props: { readonly loss: ConnectionLoss | null; readonly onReload: () => void },
): ReactNode {
  const say = useTranslate();
  const { loss } = props;
  const [drawn, setDrawn] = useState<ConnectionLoss | null>(null);
  const clip = useRef<HTMLDivElement | null>(null);
  const presence = useMemo(
    () =>
      new BannerPresence({
        draw: setDrawn,
        parts: () => slidePartsOf(clip.current),
        reduced: () => motionPolicy.reduced(),
      }),
    [],
  );
  useLayoutEffect(() => presence.want(loss), [presence, loss]);
  // After a draw, a banner just drawn slides in; once none is drawn the last slide's hold ends in
  // the same frame as the layout that no longer has the banner.
  useLayoutEffect(() => {
    if (drawn === null) presence.removedFromPage();
    else presence.drawnOnPage();
  }, [presence, drawn]);
  useLayoutEffect(() => () => presence.dispose(), [presence]);
  const words = drawn === null ? null : connectionWords(drawn, say);
  return (
    <div
      ref={clip}
      className="flow-root flex-none overflow-clip"
      aria-live="polite"
      aria-atomic="true"
      data-connection-banner={drawn ?? ""}
    >
      {drawn === null || words === null ? <div /> : (
        <div>
          <Nui.Banner
            placement="workspace"
            tone={drawn === "core" ? "warning" : "neutral"}
            icon={ICONS[drawn]}
            title={words.title}
            description={words.description}
            {...(words.action === null
              ? {}
              : { actions: [words.action], onAction: props.onReload })}
          />
        </div>
      )}
    </div>
  );
}

/**
 * The banner of the page's own state: the connection to the core, the watchdog's word and the
 * open vault's sync, read from the store, with Reload reloading the window.
 */
export function ConnectionBannerFromStore(): ReactNode {
  const coreConnected = useAppStore((state) => state.coreConnected);
  const coreRestarting = useCoreRestarting();
  const storage = useAppStore((state) => state.app?.storage);
  const loss = connectionLoss({ coreConnected, coreRestarting, storage });
  return <ConnectionBanner loss={loss} onReload={() => location.reload()} />;
}

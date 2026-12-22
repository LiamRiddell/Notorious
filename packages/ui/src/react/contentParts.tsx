/**
 * @module
 * The kit's content loading parts (ADR-0434, ADR-0406 §9), which every plugin's block view is built
 * from: `Skeleton`, the quiet bars a body draws in its stored box before its content loads;
 * `ContentSwap`, which cross-fades the content in over the skeleton in the same box; and
 * `Placeholder`, the calm card of a block whose content cannot be shown (Arriving, Trashed,
 * Unreadable, Plugin off, Unreleased or Newer). The block header is not here: the board draws it
 * above the box (issue 1934), so these parts fill only the body's own rectangle and never a title row.
 *
 * Nothing here moves the box. The skeleton has no shimmer and no spinner; the swap changes opacity
 * only, over `duration-swap` on `ease-standard`, and in one frame under reduced motion.
 *
 * ```mermaid
 * stateDiagram-v2
 *   [*] --> Waiting: the block is drawn from its index
 *   Waiting --> Swapping: its content arrives
 *   Swapping --> Shown: after duration-swap
 *   Waiting --> Shown: reduced motion, in one frame
 *   Shown --> Waiting: the content is let go
 * ```
 */
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { Nui } from "../../kit.ts";
import { cn } from "../base/lib/utils.ts";
import { type MotionPolicy, motionPolicy } from "../motion.ts";
import { DURATION } from "../motionTokens.ts";
import { skeletonBars, type SkeletonShape } from "../skeleton.ts";

/**
 * A skeleton: `count` of its shape, drawn in a box of `width` by `height` board pixels from the
 * block's index fields. It is hidden from assistive technology, since the board's mirror names
 * the block from the same fields.
 */
export function Skeleton(props: {
  readonly shape: SkeletonShape;
  readonly width: number;
  readonly height: number;
  readonly count: number;
  readonly rowHeight?: number;
  readonly columns?: number;
}): ReactNode {
  const bars = skeletonBars(props);
  return (
    <div
      aria-hidden="true"
      data-skeleton={props.shape}
      className="relative overflow-hidden"
      style={{ width: Math.max(0, props.width) || 0, height: Math.max(0, props.height) || 0 }}
    >
      {bars.map((bar) => (
        <span
          key={`${bar.x}.${bar.y}`}
          className={cn("absolute bg-skeleton", bar.round ? "rounded-full" : "rounded-xs")}
          style={{ left: bar.x, top: bar.y, width: bar.width, height: bar.height }}
        />
      ))}
    </div>
  );
}

/**
 * Whether motion is reduced now, kept current as the policy changes.
 */
function useReducedMotion(policy: MotionPolicy): boolean {
  return useSyncExternalStore(
    (listener) => policy.subscribe(listener),
    () => policy.reduced(),
    () => policy.reduced(),
  );
}

/**
 * The fade both layers of a swap share: opacity over `duration-swap` on `ease-standard`, none
 * under reduced motion.
 */
const SWAP_FADE = "[grid-area:1/1] min-h-0 min-w-0 transition-opacity " +
  "duration-[var(--duration-swap)] ease-[var(--ease-standard)] motion-reduce:transition-none";

/**
 * Which layers of a swap are drawn: the skeleton until the content is ready and, unless motion is
 * reduced, through the fade until it has `settled`; the content once it is ready. Under reduced
 * motion the frame the content arrives in is the frame the skeleton leaves.
 */
export function swapLayers(
  ready: boolean,
  reduced: boolean,
  settled: boolean,
): { readonly skeleton: boolean; readonly content: boolean } {
  return { skeleton: !ready || (!reduced && !settled), content: ready };
}

/**
 * A body's skeleton, then its content in the same box. While `ready` is false only the skeleton
 * is drawn; when it turns true the content fades in over the skeleton, which fades out and leaves
 * after `duration-swap`. Under reduced motion the skeleton leaves in the same frame the content
 * arrives. The box is `width` by `height` throughout, so nothing around it moves. `motion` is the
 * page's policy unless a test passes its own.
 */
export function ContentSwap(props: {
  readonly ready: boolean;
  readonly skeleton: ReactNode;
  readonly children?: ReactNode;
  readonly width: number;
  readonly height: number;
  readonly motion?: MotionPolicy;
  readonly clip?: boolean;
}): ReactNode {
  const reduced = useReducedMotion(props.motion ?? motionPolicy);
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (!props.ready) {
      setSettled(false);
      return;
    }
    if (reduced) return;
    // The skeleton stays for the fade, then leaves.
    const timer = setTimeout(() => setSettled(true), DURATION["duration-swap"]);
    return () => clearTimeout(timer);
  }, [props.ready, reduced]);
  const layers = swapLayers(props.ready, reduced, settled);
  return (
    <div
      data-content-swap={props.ready ? "ready" : "waiting"}
      aria-busy={props.ready ? undefined : true}
      className={cn("grid", props.clip === false ? "overflow-visible" : "overflow-hidden")}
      style={{ width: Math.max(0, props.width) || 0, height: Math.max(0, props.height) || 0 }}
    >
      {layers.skeleton && (
        <div
          aria-hidden="true"
          data-swap-skeleton=""
          className={cn(SWAP_FADE, props.ready && "opacity-0")}
        >
          {props.skeleton}
        </div>
      )}
      {layers.content && (
        <div data-swap-content="" className={cn(SWAP_FADE, "starting:opacity-0")}>
          {props.children}
        </div>
      )}
    </div>
  );
}

/**
 * The read states a pointed block whose content cannot be shown is in (ADR-0404 §2): its document
 * has not arrived, is in the trash, cannot be read, belongs to a plugin that is off or held back
 * until its own release (ADR-0403), was made by a newer version this build has never heard of, or
 * belongs to a plugin this build has at a version older than the content (ADR-0408), which asks
 * for the update.
 */
export type PlaceholderState =
  | "arriving"
  | "trashed"
  | "unreadable"
  | "pluginOff"
  | "unreleased"
  | "newer"
  | "updateRequired";

/**
 * Every read state, in the order the stories show them.
 */
export const PLACEHOLDER_STATES: readonly PlaceholderState[] = Object.freeze([
  "arriving",
  "trashed",
  "unreadable",
  "pluginOff",
  "unreleased",
  "newer",
  "updateRequired",
]);

/**
 * The states that may offer an action: turning the plugin on in Labs, restoring from the trash,
 * reading again, or getting the update. An Unreleased block offers nothing, since nothing turns
 * its plugin on; a Newer one offers nothing, since no update is known to show it; an Arriving one
 * waits on its own.
 */
const ACTIONABLE: ReadonlySet<PlaceholderState> = new Set([
  "pluginOff",
  "trashed",
  "unreadable",
  "updateRequired",
]);

/**
 * True when a placeholder in `state` may offer an action.
 */
export function placeholderOffersAction(state: PlaceholderState): boolean {
  return ACTIONABLE.has(state);
}

/**
 * The icon and tone of each state.
 */
const STATE_LOOK: Readonly<Record<PlaceholderState, { icon: string; tone: "info" | "warning" }>> =
  Object.freeze({
    arriving: { icon: "cloud", tone: "info" },
    trashed: { icon: "trash-2", tone: "info" },
    unreadable: { icon: "triangle-alert", tone: "warning" },
    pluginOff: { icon: "puzzle", tone: "info" },
    unreleased: { icon: "puzzle", tone: "info" },
    newer: { icon: "puzzle", tone: "info" },
    updateRequired: { icon: "download", tone: "info" },
  });

/**
 * A pointed block's placeholder, in its stored box: the state's words, which the caller takes from
 * the catalog (ADR-0403's for Unreleased, "Made in a newer version" for Newer), and an action only
 * where the state allows one; an action given for any other state is not drawn. Every word is
 * drawn as text.
 */
export function Placeholder(props: {
  readonly state: PlaceholderState;
  readonly title: string;
  readonly description: string;
  readonly width: number;
  readonly height: number;
  readonly action?: { readonly label: string; readonly run: () => void };
}): ReactNode {
  const look = STATE_LOOK[props.state];
  const action = placeholderOffersAction(props.state) ? props.action : undefined;
  return (
    <div
      role="group"
      aria-label={props.title}
      data-placeholder-state={props.state}
      className="flex items-start overflow-hidden rounded-xl border border-dashed border-border bg-card p-2"
      style={{ width: Math.max(0, props.width) || 0, height: Math.max(0, props.height) || 0 }}
    >
      <div className="pointer-events-auto w-full min-w-0" data-edit-keep="">
        <Nui.Notice
          tone={look.tone}
          icon={look.icon}
          title={props.title}
          {...(action === undefined ? {} : { action: action.label, onAction: action.run })}
        >
          {props.description}
        </Nui.Notice>
      </div>
    </div>
  );
}

/**
 * @module
 * The board's panels take the core's updates inside a React transition (#1446, ADR-0032): a feed
 * that changed (the activity log read again, a thread's new message, the comments) is drawn at
 * transition priority, so a burst from fifteen writers waits behind the person's keystrokes and
 * never delays one. `useSyncExternalStore` cannot do this, since it always draws at once; this
 * hook follows the source itself and hands each change to `startTransition`.
 *
 * ```mermaid
 * flowchart LR
 *   CORE["The core's events"] --> FEED["A feed: ActivityFeed, ThreadFeed, BoardComments"]
 *   FEED -->|"a change"| FOLLOW["followInTransition"]
 *   FOLLOW -->|"startTransition"| STATE["The panel's state"]
 *   KEYS["Keystrokes, gestures"] -->|"drawn first"| PAGE["The page"]
 *   STATE -->|"after them"| PAGE
 * ```
 */
import { startTransition, useEffect, useState } from "react";

/**
 * Something that holds a state and says when it changed.
 */
export interface SnapshotSource<State> {
  /**
   * Calls `listener` after each change; answers the function that stops it.
   */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * The state now.
   */
  readonly read: () => State;
}

/**
 * How work is put in a transition: React's `startTransition`, or a stand-in in tests.
 */
export type TransitionStart = (work: () => void) => void;

/**
 * Follows `source`, handing each state it changes to into `apply` inside a transition; answers
 * the function that stops it. The state is read when the transition runs, so a burst of changes
 * applies the latest.
 */
export function followInTransition<State>(
  source: SnapshotSource<State>,
  apply: (state: State) => void,
  start: TransitionStart = startTransition,
): () => void {
  return source.subscribe(() => start(() => apply(source.read())));
}

/**
 * What a component holds of a source: the source, so a new one is told apart, and its state.
 */
interface Held<State> {
  readonly source: SnapshotSource<State>;
  readonly state: State;
}

/**
 * The state of `source`, read when the component first draws and then after each change inside
 * a transition. A new source is read at once. Callers keep `source` the same object while it
 * names the same feed (`useMemo`), or every draw reads it again.
 */
export function useTransitionSnapshot<State>(source: SnapshotSource<State>): State {
  const [held, setHeld] = useState<Held<State>>(() => ({ source, state: source.read() }));
  // A new source: its state now, without waiting for a change.
  const current = held.source === source ? held : { source, state: source.read() };
  if (current !== held) setHeld(current);
  useEffect(() => {
    // A change between the draw and this effect is taken now, then each one after it.
    const latest = source.read();
    if (latest !== current.state) startTransition(() => setHeld({ source, state: source.read() }));
    return followInTransition(source, (state) => setHeld({ source, state }));
  }, [source]);
  return current.state;
}

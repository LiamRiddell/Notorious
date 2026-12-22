/**
 * @module
 * What runs and ends the animation of each change of the chat's shape, with no React in it so every
 * step can be tested with stand-in parts (agent chat step 4, docs/features/agent-chat.md section 7).
 * The layer's hook (`useChatTransition`) holds one driver and hands it each change once.
 *
 * Two rules sit here. A chat that leaves a larger shape keeps that shape drawn until its exit has
 * played, and the render that carries the change already draws the old shape (`shapeToDraw`), so the
 * title row, the pills and the content are on the page for the exit to animate and never vanish in a
 * frame (the owner's report on the collapse button, fb-mxd6igoe-fd825a). And a chat that leaves a
 * column or full screen for the bar fades the bar in once the exit is over, so the bar never appears
 * in a single frame either.
 *
 * ```mermaid
 * sequenceDiagram
 *   participant Store
 *   participant Layer
 *   participant Driver
 *   Store->>Layer: change n, to the bar
 *   Layer->>Layer: draws the old shape (shapeToDraw: unstarted exit)
 *   Layer->>Driver: begin(change n)
 *   Driver->>Layer: started n, lingering = old shape
 *   Driver->>Driver: exit plays, parts leave
 *   Driver->>Driver: bar arrives (fade in), then cancel
 *   Driver->>Layer: lingering = none
 * ```
 */
import type { ChatRect } from "./chatGeometry.ts";
import {
  arriveAsBar,
  type ChatMotionTargets,
  runTransition,
  transitionKind,
  type TransitionRun,
} from "./chatMotion.ts";
import type { ChatShape } from "./chatShape.ts";
import type { ShapeChange } from "./chatStore.ts";

/**
 * Whether a change from `from` to `to` is an exit: the chat leaves a larger shape, so that shape's
 * parts must stay drawn, where they were, until the exit has played. Never under reduced motion,
 * where the end state is the state.
 */
export function exitsTheOldShape(from: ChatShape, to: ChatShape, reduced: boolean): boolean {
  if (reduced) return false;
  const kind = transitionKind(from, to);
  return kind === "shrink" || kind === "fade-out";
}

/**
 * The shape the layer draws in this render, or null for the store's own shape. A change not yet
 * begun that is an exit answers the old shape, so the commit that carries it still has the parts the
 * exit animates; a change not yet begun that is not an exit answers the store's shape even while an
 * earlier exit lingers, since the new request has taken over; otherwise the shape the driver holds.
 */
export function shapeToDraw(
  pending: ShapeChange | null,
  started: number,
  lingering: ChatShape | null,
  reduced: boolean,
): ChatShape | null {
  if (pending !== null && pending.id !== started) {
    return exitsTheOldShape(pending.from, pending.to, reduced) ? pending.from : null;
  }
  return lingering;
}

/**
 * What the driver asks of the layer.
 */
export interface DriverHost {
  /**
   * The parts that animate, or null while the host is not drawn.
   */
  targets(): ChatMotionTargets | null;
  /**
   * The placement's rectangle for a shape.
   */
  rectOf(shape: ChatShape): ChatRect | null;
  /**
   * Whether motion is reduced, read when a change begins.
   */
  reduced(): boolean;
  /**
   * Tells the layer which change has begun, so it stops answering the old shape by itself.
   */
  setStarted(id: number): void;
  /**
   * Tells the layer which old shape to keep drawn, or none.
   */
  setLingering(shape: ChatShape | null): void;
}

/**
 * The last change each store has begun, so a layer that is mounted again (an error boundary redrew
 * it) is not handed an old change and does not play an exit that ended long ago.
 */
const begunChanges = new WeakMap<object, number>();

/**
 * Runs one change of shape at a time and ends it: a new change takes over from the running one, a
 * hurry ends it at its end state, and a dispose takes its animations off.
 */
export class ChatTransitionDriver {
  private running: TransitionRun | null = null;
  private readonly host: DriverHost;
  private readonly owner: object;

  constructor(host: DriverHost, owner: object) {
    this.host = host;
    this.owner = owner;
  }

  /**
   * Begins the transition of `change`, once. A change this store has already begun only marks itself
   * started. Marks the change started before anything else, so the layer never keeps an old shape
   * for a change nobody is playing.
   */
  begin(change: ShapeChange): void {
    const reduced = this.host.reduced();
    this.host.setStarted(change.id);
    if (change.id <= (begunChanges.get(this.owner) ?? 0)) return;
    const targets = this.host.targets();
    if (targets === null) return;
    begunChanges.set(this.owner, change.id);
    // The request that hurried the running transition has already ended it at its end state; it is
    // taken off now, so the new shape is drawn as the styles say and the new run starts clean.
    this.running?.cancel();
    const run = runTransition(change.from, change.to, targets, {
      from: this.host.rectOf(change.from),
      to: this.host.rectOf(change.to),
    }, reduced);
    this.running = run;
    this.host.setLingering(exitsTheOldShape(change.from, change.to, reduced) ? change.from : null);
    void run.finished.then(() => this.settle(run, change, targets, reduced));
  }

  /**
   * Ends the running transition at its end state; the request that asked for more motion hurries it.
   */
  hurry(): void {
    this.running?.finish();
  }

  /**
   * Takes the running animations off, for a chat that goes away mid transition.
   */
  dispose(): void {
    if (this.running === null) return;
    this.running.cancel();
    this.running = null;
    // A layer drawn again over the same change (a remount) would otherwise keep the old shape.
    this.host.setLingering(null);
  }

  /**
   * What follows a run that ended by itself: the exit to the bar hands over to the bar's arrival, and
   * any other leaves the layout to the new shape.
   */
  private settle(
    run: TransitionRun,
    change: ShapeChange,
    targets: ChatMotionTargets,
    reduced: boolean,
  ): void {
    if (this.running !== run) return;
    this.running = null;
    if (run.kind === "fade-out" && change.to === "bar") {
      // The arrival starts before the exit is taken off, so the host is never drawn at full opacity
      // in between, and the layer is told to draw the bar under it.
      const arrival = arriveAsBar(targets, reduced);
      this.running = arrival;
      run.cancel();
      this.host.setLingering(null);
      void arrival.finished.then(() => {
        if (this.running !== arrival) return;
        this.running = null;
        arrival.cancel();
      });
      return;
    }
    run.cancel();
    this.host.setLingering(null);
  }
}

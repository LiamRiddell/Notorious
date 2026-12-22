/**
 * @module
 * A card's error boundary (#95, ADR-0122): a kind's card or editor that throws while drawing is
 * replaced, for that block alone, by a card saying which kind failed with a Reload block button,
 * so one broken module never takes down the board. The failure is written to the page's log once
 * per block. The card is tried again when the block changes or when `app.block.reload` asks.
 */
import { Component, type ReactNode, useSyncExternalStore } from "react";
import { BLOCK_FAILURES, type FailedPart } from "./blockFailures.ts";
import { BLOCK_RELOADS } from "./blockReloads.ts";
import { FailedCard } from "./fallbackCard.tsx";
import type { SceneBlock } from "./shared/contract.ts";

/**
 * What the boundary holds: the block its card draws, the kind's noun, which part it draws (the
 * card, or the editor while an edit is open), and the card.
 */
export interface BoundaryProps {
  readonly block: SceneBlock;
  readonly noun: string;
  readonly part: Extract<FailedPart, "card" | "editor">;
  readonly children: ReactNode;
}

/**
 * Whether the card threw, and for which block.
 */
interface BoundaryState {
  readonly failed: SceneBlock | null;
}

/**
 * Draws its card, or the failed card once the card threw for the block it holds now.
 */
export class CardBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { failed: null };

  /**
   * Remembers that the card threw; React then draws the failed card.
   */
  static getDerivedStateFromError(): Partial<BoundaryState> {
    return { failed: FAILED };
  }

  override componentDidCatch(thrown: unknown): void {
    const { block, part } = this.props;
    BLOCK_FAILURES.record(part, block.kind, block.id, thrown);
    // The block the card failed for, so a changed block gets another try.
    this.setState({ failed: block });
  }

  override render(): ReactNode {
    const failed = this.state.failed;
    const stillFailed = failed === FAILED || failed === this.props.block;
    return stillFailed
      ? <FailedCard block={this.props.block} noun={this.props.noun} />
      : this.props.children;
  }
}

/**
 * The card's boundary, made anew each time a reload is asked for its block, so a reloaded card is
 * drawn from its kind's module afresh.
 */
export function BlockBoundary(props: BoundaryProps): ReactNode {
  const id = props.block.id;
  const count = () => BLOCK_RELOADS.count(id);
  const reloads = useSyncExternalStore(BLOCK_RELOADS.subscribe, count, count);
  return <CardBoundary key={reloads} {...props} />;
}

/**
 * What `app.block.reload` does: the block's failures may be written again, and its card is drawn
 * afresh.
 */
export function reloadBlock(id: string): void {
  BLOCK_FAILURES.forgetBlock(id);
  BLOCK_RELOADS.reload(id);
}

/**
 * Marks a failure before `componentDidCatch` names the block it was for.
 */
const FAILED: SceneBlock = Object.freeze({
  id: "",
  kind: "",
  x: 0,
  y: 0,
  w: 0,
  h: 0,
  title: "",
  text: "",
  parent: null,
  collapsed: false,
  z: "",
  locked: false,
  lockedBy: null,
  style: Object.freeze({}),
});

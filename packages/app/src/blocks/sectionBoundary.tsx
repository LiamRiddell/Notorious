/**
 * @module
 * A toolbar section's error boundary (#95, ADR-0122): a section whose cells throw while drawing,
 * or while the bar works out what they show, is left off the bar, and the rest of the bar keeps
 * working. The failure is written to the page's log once per section, and the section is tried
 * again when the selection gives the bar a new one.
 */
import { Component, type ReactNode } from "react";
import { BLOCK_FAILURES } from "./blockFailures.ts";

/**
 * What the boundary holds: the section, by its id and as the bar holds it now, and its cells.
 */
interface SectionBoundaryProps {
  readonly id: string;
  readonly section: object;
  readonly children: ReactNode;
}

/**
 * The section that threw, or null.
 */
interface SectionBoundaryState {
  readonly failed: object | null;
}

/**
 * Something that is no section, which marks a failure before the section is named.
 */
const FAILED = Object.freeze({});

/**
 * Draws its section's cells, or nothing once they threw for the section it holds now.
 */
export class SectionBoundary extends Component<SectionBoundaryProps, SectionBoundaryState> {
  override state: SectionBoundaryState = { failed: null };

  /**
   * Remembers that the cells threw; React then draws nothing in their place.
   */
  static getDerivedStateFromError(): Partial<SectionBoundaryState> {
    return { failed: FAILED };
  }

  override componentDidCatch(thrown: unknown): void {
    sectionFailed(this.props.id, thrown);
    this.setState({ failed: this.props.section });
  }

  override render(): ReactNode {
    const failed = this.state.failed;
    return failed === FAILED || failed === this.props.section ? null : this.props.children;
  }
}

/**
 * Writes a toolbar section's failure to the page's log, once for the section.
 */
export function sectionFailed(id: string, thrown: unknown): void {
  BLOCK_FAILURES.record("toolbar", id, "", thrown);
}

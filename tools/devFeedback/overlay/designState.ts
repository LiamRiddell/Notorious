/**
 * @module
 * What the design view draws, as plain data (ADR-0646): its phase, its rows and rounds, and the
 * ring and name tag of the picked element. `design.ts` holds the controller that produces it.
 */
import type { EdgeBox } from "./designModel.ts";

/**
 * The phases of the design view, in the order a person meets them.
 */
export type DesignPhase =
  | "brief"
  | "generating"
  | "ready"
  | "refused"
  | "picking"
  | "applied"
  | "detached";

/**
 * One variation as the card draws it.
 */
export interface DesignVariationView {
  /**
   * The variation's own id (its scope), the same on every read, so a variation the checks left out
   * never shifts the others.
   */
  readonly id: string;
  /**
   * The name on the switcher: A, B, C in the first round, B1, B2, B3 in the round made from B.
   */
  readonly label: string;
  readonly title: string;
  /**
   * The one line under the title in the option row.
   */
  readonly reason: string;
  readonly changed: string;
  readonly why: string;
  readonly accessibility: string;
  readonly tokens: readonly string[];
  readonly props: readonly string[];
  /**
   * Plain words for the props the live preview cannot show on the picked element; empty when it
   * shows them all.
   */
  readonly previewNote: string;
  /**
   * True while the rationale of a row that was shown early is still being written, so the details
   * say so instead of showing a placeholder as a reason.
   */
  readonly rationalePending?: boolean;
}

/**
 * One round as the card lists it.
 */
export interface DesignRoundView {
  readonly round: number;
  readonly note: string | null;
  readonly fromLabel: string | null;
}

/**
 * What the card draws.
 */
export interface DesignViewState {
  /**
   * Changes for each new card, so a new request starts clean.
   */
  readonly id: number;
  readonly phase: DesignPhase;
  /**
   * What was picked, in words a person reads: "Button · Get started".
   */
  readonly about: string;
  /**
   * The exact path of what was picked, kept for a hover and a details row.
   */
  readonly detail: string;
  /**
   * The picked element's box in window pixels at the pick, which the card is placed beside.
   */
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly brief: string;
  readonly count: number;
  /**
   * The place shown now: 0 is the original, 1 the first variation.
   */
  readonly current: number;
  readonly round: number;
  /**
   * The newest round the thread holds; `round` is the one shown, which may be an earlier one.
   */
  readonly latest: number;
  readonly rounds: readonly DesignRoundView[];
  /**
   * The words in the footer's revise field, sent as a new round with Enter.
   */
  readonly note: string;
  /**
   * Changes each time the revise field should take focus (R).
   */
  readonly reviseFocus: number;
  /**
   * Whether the option rows draw thumbnails: on, or unavailable with the plain reason in
   * `thumbnailNote`. `epoch` changes with each new set of thumbnails, so a row draws its own again.
   */
  readonly thumbnails: "on" | "unavailable";
  readonly thumbnailNote: string;
  readonly epoch: number;
  /**
   * How many times the owner has chosen a row, by key or by click; the opening wear of variation A
   * is not one. The list scrolls the chosen row into view when this changes. Left out, none yet.
   */
  readonly chosen?: number;
  readonly variations: readonly DesignVariationView[];
  /**
   * How many rows of the round are still on the way, while the round is being written (0 when every
   * row is in and the rationales are still arriving); left out when the round is whole. The rows
   * that are in can be worn and picked, and the rest are drawn as pending rows.
   */
  readonly arriving?: number | undefined;
  /**
   * What went wrong, in plain words, for a refused round; null otherwise.
   */
  readonly reason: string | null;
  readonly refused: readonly string[];
  /**
   * What the agent is doing now, from the thread's latest line; empty when it has said nothing.
   */
  readonly working: string;
  /**
   * Changes each time the view should take focus.
   */
  readonly focus: number;
}

/**
 * The ring and the name tag of the picked element, in window pixels. Nothing else of design mode is
 * drawn over the page.
 */
export interface DesignMark {
  readonly box: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  readonly label: string;
  /**
   * Whether a box in window pixels is busy (a pin, or page text), so the name tag keeps off it.
   */
  readonly blocked?: ((area: EdgeBox) => boolean) | undefined;
}

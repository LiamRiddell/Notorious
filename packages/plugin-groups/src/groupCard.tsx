/**
 * @module
 * A group's card (#188, ADR-0126): nothing. A group has no content of its own, so the card layer
 * draws its members and the overlay draws the selection around them; this is here only so every
 * kind has a card.
 */
import { memo, type ReactNode } from "react";
import type { CardBodyProps } from "@notorious/app/plugin";

/**
 * The group's card, which draws nothing.
 */
export const GroupCard = memo(function GroupCard(_props: CardBodyProps): ReactNode {
  return null;
});

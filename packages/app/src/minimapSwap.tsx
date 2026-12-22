/**
 * @module
 * The zoom card's minimap before the board has arrived (#3372, ADR-0606): the kit's `ContentSwap`
 * holds the minimap's box at its final size, drawing a skeleton on the card's material until the
 * board's camera arrives and then crossing over to the map over `duration-swap` (one frame under
 * reduced motion). The map is not mounted until then. The boxes pass presses through and the map
 * takes them again, so the card's empty corners stay the board's (#1789).
 */
import type { ReactNode } from "react";
import { ContentSwap, Skeleton } from "@notorious/ui/react";
import { MINIMAP_SIZE } from "./boardMinimap.tsx";

/**
 * How many nodes the skeleton draws: a sign of a map, not a copy of one.
 */
export const MINIMAP_SKELETON_NODES = 6;

/**
 * The minimap's box while `pending`, its skeleton, then `children` (the map) once it is not.
 */
export function MinimapSwap(
  props: { readonly pending: boolean; readonly children: ReactNode },
): ReactNode {
  return (
    <div className="pointer-events-none" data-minimap-swap="">
      <ContentSwap
        ready={!props.pending}
        width={MINIMAP_SIZE.width}
        height={MINIMAP_SIZE.height}
        clip={false}
        skeleton={
          <div
            className="nui-float box-border rounded-[var(--radius-island)]"
            style={{ width: MINIMAP_SIZE.width, height: MINIMAP_SIZE.height }}
          >
            <Skeleton
              shape="nodes"
              width={MINIMAP_SIZE.width}
              height={MINIMAP_SIZE.height}
              count={MINIMAP_SKELETON_NODES}
            />
          </div>
        }
      >
        {props.children}
      </ContentSwap>
    </div>
  );
}

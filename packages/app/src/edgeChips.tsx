/**
 * @module
 * The chips at the canvas edge that point to collaborators whose pointers are off screen (#161,
 * ADR-0228). Clicking one glides the view to that pointer without following; Shift+click follows
 * them while the presence plugin offers following, and glides otherwise (#1605). They are hidden while collaborators' cursors are hidden, for anyone idle, and for a
 * pointer that is back in view, in the same render. The rules live in `edgeChips.ts`.
 */
import { memo, type ReactNode } from "react";
import { sessionColor } from "./sessionColor.ts";
import { useSize } from "./elementSize.ts";
import { chipCall, chipLabel, type EdgeChip, edgeChips } from "./edgeChips.ts";
import { commandIsShown } from "./blocks/pluginRows.ts";
import { useIdlePeople } from "./peopleBar.tsx";
import { useAppStore } from "./store/appStore.ts";
import { useBoardStore } from "./store/boardStore.ts";
import type { PageCall } from "./toolSlots.ts";

/**
 * The first letter of a name for a chip's face, or a dot for a name with none.
 */
function faceOf(chip: EdgeChip): string {
  if (chip.members.length > 1) return `+${chip.members.length}`;
  const [first] = [...(chip.members[0]?.name.trim() ?? "")];
  return first?.toUpperCase() ?? "•";
}

/**
 * The chips over the board's edge; each runs `app.view.center_on`, or `app.view.follow` with Shift.
 */
export const EdgeChips = memo(function EdgeChips(
  props: { readonly run: (call: PageCall) => void },
): ReactNode {
  const peers = useBoardStore((state) => state.peers);
  const camera = useBoardStore((state) => state.camera);
  const shown = useAppStore((state) => state.app?.preferences?.cursors) !== "hidden";
  const idle = useIdlePeople(peers);
  const [ref, size] = useSize();
  const chips = shown && camera !== null
    ? edgeChips(peers, camera, size.width, size.height, idle)
    : [];
  return (
    <div
      ref={ref}
      data-edge-chips=""
      className="pointer-events-none absolute inset-0 z-[var(--z-float)] overflow-hidden rounded-[inherit]"
    >
      {chips.map((chip) => {
        const [first] = chip.members;
        if (first === undefined) return null;
        const color = sessionColor(first.session);
        const label = chipLabel(chip);
        return (
          <button
            key={first.session}
            type="button"
            data-edge-chip={first.session}
            aria-label={label}
            data-tip={label}
            className="pointer-events-auto absolute flex h-[calc(var(--space-unit)*5)] min-w-[var(--space-5)] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full px-[var(--space-0-5)] text-mono-small text-[var(--foreground-on-color)] shadow-xs"
            style={{
              left: chip.x,
              top: chip.y,
              backgroundColor: color,
            }}
            onClick={(event) =>
              props.run(chipCall(first, event.shiftKey, commandIsShown("app.view.follow")))}
          >
            <span aria-hidden="true" data-edge-chip-face="">{faceOf(chip)}</span>
            <span
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-1/2 size-[calc(var(--space-unit)*5)] -translate-x-1/2 -translate-y-1/2"
              style={{ transform: `rotate(${chip.angle}rad)` }}
            >
              <span
                className="absolute size-0 border-y-[length:var(--space-1)] border-l-[length:calc(var(--space-unit)*1.5)] border-y-transparent"
                style={{
                  borderLeftColor: color,
                  right: "calc(var(--space-unit) * -1.75)",
                  top: "calc(var(--space-unit) * 1.5)",
                }}
              />
            </span>
          </button>
        );
      })}
    </div>
  );
});

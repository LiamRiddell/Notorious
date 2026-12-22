/**
 * @module
 * What a text color or highlight cell opens (#211, ADR-0121): the shared palette popover
 * (`BoardStylePopover`, #202) with its colors: for a text color the vault's brand colors, the
 * board's 23, My colors and a custom color; for a highlight No color, the pale colors and yellow.
 * A color chosen runs the control's command once per input as one change, the color as each
 * input's `value` (null for No color), and closes the popover: during an edit `app.text.color`
 * over the selection or at the caret, one step of the edit's undo; over selected blocks
 * `board.blocks.format`. Nothing is previewed on hover, since a mark over a run of text is not a
 * block's style the scene can show ahead. A custom color chosen joins My colors, as a fill's does.
 *
 * ```mermaid
 * flowchart LR
 *   CELL["A or pen over a bar"] --> POPOVER["BoardStylePopover: colors"]
 *   POPOVER -->|"a color, or No color"| RUN["markColorRun: the command, value set"]
 *   RUN --> CLOSE["The popover closes; an edit gets the keyboard back"]
 * ```
 */
import { type ReactNode, useCallback, useSyncExternalStore } from "react";
import { BoardStylePopover, type StylePart } from "@notorious/ui/colors";
import { isCustomColor } from "@notorious/ui";
import { markColorRun, type MarkColorTarget } from "./blocks/selectionToolbar.ts";
import type { ActionTarget } from "./blocks/shared/contract.ts";
import { type StylePorts, useBrandColors } from "./stylePanel.tsx";

/**
 * What the palette is given: what it colors, its name, the style ports for My colors and brand
 * colors, whether it was opened from the keyboard, and how to run a choice and close.
 */
export interface MarkColorPanelProps {
  readonly target: MarkColorTarget;
  readonly label: string;
  readonly ports: StylePorts | undefined;
  readonly keyboard: boolean;
  run(does: ActionTarget): void;
  onClose(): void;
}

/**
 * No My colors: a bar with no style ports.
 */
const NO_COLORS: readonly string[] = Object.freeze([]);

/**
 * The parts a palette that takes a custom color draws: brand colors, then all colors.
 */
const CUSTOM_PARTS: readonly StylePart[] = Object.freeze(["brand", "colors"]);

/**
 * The part a palette of fixed colors draws.
 */
const FIXED_PARTS: readonly StylePart[] = Object.freeze(["colors"]);

/**
 * Keeps every key but Escape inside the palette, so the toolbar's own keys never move the focus
 * out of it; the toolbar's popup takes Escape.
 */
function keepKeys(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.key !== "Escape") event.stopPropagation();
}

/**
 * The person's My colors as they are now, drawn again when another window or the core changes
 * them; none with no style ports.
 */
function useMyColors(ports: StylePorts | undefined): readonly string[] {
  const subscribe = useCallback(
    (listener: () => void) => ports?.subscribeColors?.(listener) ?? (() => {}),
    [ports],
  );
  return useSyncExternalStore(subscribe, () => ports?.recentColors() ?? NO_COLORS);
}

/**
 * The palette of a text color or a highlight.
 */
export function MarkColorPanel(props: MarkColorPanelProps): ReactNode {
  const { target, ports } = props;
  const custom = target.item.allowCustom;
  const recent = useMyColors(ports);
  const brand = useBrandColors(ports?.brand);
  const port = ports?.brand;
  return (
    <div className="flex min-h-0 flex-col" onKeyDown={keepKeys}>
      <BoardStylePopover
        label={props.label}
        parts={custom ? CUSTOM_PARTS : FIXED_PARTS}
        palette={target.item.palette}
        color={target.value}
        allowNone
        allowCustom={custom}
        recent={custom ? recent : NO_COLORS}
        brand={custom ? brand : undefined}
        onAddBrand={port === undefined ? undefined : (name, hex) => port.add(name, hex)}
        onRenameBrand={port === undefined ? undefined : (id, name) => port.rename(id, name)}
        onRemoveBrand={port === undefined ? undefined : (id) => port.remove(id)}
        onRemoveColor={ports?.forgetColor === undefined
          ? undefined
          : (color) => ports.forgetColor?.(color)}
        autoFocus={props.keyboard}
        onPreview={() => {}}
        onCommit={(choice) => {
          if (choice.part !== "color") return;
          if (isCustomColor(choice.value)) ports?.keepColor?.(choice.value);
          props.run(markColorRun(target, choice.value));
          props.onClose();
        }}
      />
    </div>
  );
}

/**
 * @module
 *
 * The kit cards of a board: the buried lines and the component that draws every card.
 */
import { memo, type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { type LineMarks } from "@notorious/canvas";
import { SELECTION_SCOPE } from "@notorious/ui";
import { preloadEditors } from "../blocks/registry.ts";
import { PeerCursorList } from "../peerCursors.tsx";
import { LinkFieldLayer } from "../editing/linkFieldPopover.tsx";
import { SlashMenuLayer } from "../editing/slashMenuLayer.tsx";
import { PeekCard } from "../peekCard.tsx";
import { type EditSource, type HeldSource, NO_HELD } from "./kitCardParts.ts";
import { KitCard, whenIdle } from "./kitCard.tsx";
import { cardsAndLines, KitCardLayer, LiveCard } from "./kitCardLayer.tsx";

/**
 * One buried connector between the cards (ADR-0125): an svg over the rectangle it covers, in
 * board units, its line stroked, its solid caps filled, its open caps filled in the board's color
 * and edged, and its open runs stroked, as the canvas over the cards draws a line.
 */
export const BuriedLine = memo(function BuriedLine(
  props: { readonly id: string; readonly marks: LineMarks },
): ReactNode {
  const { marks } = props;
  const { bounds } = marks;
  const w = Math.max(bounds.w, 1);
  const h = Math.max(bounds.h, 1);
  const stroke = { stroke: marks.color, strokeWidth: marks.width, strokeOpacity: marks.opacity };
  return (
    <svg
      aria-hidden="true"
      data-line={props.id}
      className="absolute top-0 left-0 overflow-visible"
      width={w}
      height={h}
      viewBox={`${bounds.x} ${bounds.y} ${w} ${h}`}
      style={{ transform: `translate(${bounds.x}px, ${bounds.y}px)`, transformOrigin: "0 0" }}
    >
      <path
        d={marks.line}
        fill="none"
        strokeLinecap={marks.round ? "round" : "butt"}
        strokeLinejoin="miter"
        {...stroke}
      />
      {marks.solid === ""
        ? null
        : <path d={marks.solid} fill={marks.color} fillOpacity={marks.opacity} />}
      {marks.hollow === ""
        ? null
        : <path d={marks.hollow} fill={marks.board} fillOpacity={marks.opacity} {...stroke} />}
      {marks.strokes === ""
        ? null
        : <path d={marks.strokes} fill="none" strokeLinecap="butt" {...stroke} />}
    </svg>
  );
});

/**
 * No edit, for a card layer with no edit controller.
 */
const NO_EDITS: EditSource = Object.freeze({
  subscribe: () => () => {},
  current: () => null,
  surface: () => {},
});

/**
 * The attributes of the element holding the cards: inside it the kit's selected and edited
 * states are drawn in the selection blue, never the kit's signal orange (ADR-0049).
 */
const BOARD_ITEMS: Readonly<Record<string, string>> = Object.freeze({ [SELECTION_SCOPE]: "" });

/**
 * The cards on screen, over the scene's canvas, with the card being edited in its own slot after
 * them all and other people's cursors over everything while the layer draws the cards (#147).
 */
export function KitCards(
  props: {
    readonly layer: KitCardLayer;
    /**
     * Where the edit open now comes from: the board's edit controller.
     */
    readonly edits?: EditSource | null;
    /**
     * Where a block held in place without a text edit comes from: the board's table cells.
     */
    readonly held?: HeldSource | null;
    /**
     * Lets the wheel and a middle drag over the cards' own controls (a board link's Open arrow)
     * move the board as over the canvas; answers what stops it.
     */
    readonly listenToSurface?: ((element: HTMLElement) => () => void) | null;
    /**
     * Told each time a card is drawn, by its block's id: what the stories count draws with.
     */
    readonly onCardRender?: (id: string) => void;
  },
): ReactNode {
  const { layer, listenToSurface } = props;
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current;
    if (element === null || listenToSurface === null || listenToSurface === undefined) return;
    return listenToSurface(element);
  }, [listenToSurface]);
  useEffect(() => whenIdle(preloadEditors), []);
  const edits = props.edits ?? NO_EDITS;
  const ids = useSyncExternalStore(layer.subscribe, layer.ids, layer.ids);
  const slots = useSyncExternalStore(layer.subscribe, layer.lineSlots, layer.lineSlots);
  const pinned = useSyncExternalStore(layer.subscribe, layer.editingCard, layer.editingCard);
  const open = useSyncExternalStore(edits.subscribe, edits.current, edits.current);
  const peek = useSyncExternalStore(layer.subscribePeek, layer.currentPeek, layer.currentPeek);
  const report = (id: string, height: number, width?: number) => layer.onHeight(id, height, width);
  const onHeight = useRef(report).current;
  const edited = open !== null && pinned !== null && pinned.block.id === open.session.target.id;
  const holder = props.held ?? NO_HELD;
  const heldId = useSyncExternalStore(holder.subscribe, holder.held, holder.held);
  const held = !edited && pinned !== null && heldId === pinned.block.id;
  return (
    <div
      ref={root}
      className="pointer-events-none absolute inset-0 overflow-hidden"
      {...BOARD_ITEMS}
    >
      <div
        ref={(element) => layer.attach(element)}
        className="absolute top-0 left-0 origin-top-left"
      >
        {cardsAndLines(ids, slots, (id) => (
          <LiveCard
            key={id}
            id={id}
            layer={layer}
            onHeight={onHeight}
            onRender={props.onCardRender}
          />
        ))}
        {edited
          ? (
            <KitCard
              key={`edit:${open.session.id}`}
              card={pinned}
              onHeight={onHeight}
              onElement={layer.element}
              editing={open}
              surface={edits.surface}
            />
          )
          : null}
        {held
          ? (
            <KitCard
              key={`held:${pinned.block.id}`}
              card={pinned}
              onHeight={onHeight}
              onElement={layer.element}
            />
          )
          : null}
        <PeerCursorList places={layer.cursors} />
      </div>
      {/* Outside the moving layer, so the field is placed on the page under its text. */}
      {edits.links === undefined ? null : <LinkFieldLayer fields={edits.links} />}
      {edits.slash === undefined ? null : <SlashMenuLayer menus={edits.slash} />}
      <PeekCard peek={peek} />
    </div>
  );
}

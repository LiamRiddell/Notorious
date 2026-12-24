/**
 * @module
 * The Layers panel (#140, ADR-0134): a board's layers are sheets stacked one over another, each
 * holding blocks, and this panel docked at the right of the board lists them from the top down,
 * as the reference whiteboard's does. A click on a row makes it the active layer, the one the
 * person's new blocks go on; the eye hides or shows a layer for everyone, and the lock locks or
 * unlocks it; a double click or F2 renames it; a drag, or Alt with Up or Down, moves it up or down;
 * the plus adds a layer at the top and the bin removes one (its blocks go on Default until an
 * undo). The layer holding the whole selection carries a dot. Up and Down move between the rows.
 * Every change runs a board command, so the panel does nothing an agent cannot. It is the layers
 * plugin's (ADR-0377), docked through the page's `boardPanels`; where it docks, and the active
 * layer, are the board's.
 *
 * ```mermaid
 * flowchart LR
 *   STORE["The board store: layers, active layer, selection"] --> ROWS["Rows from the top down"]
 *   ROWS -->|"click"| ACTIVE["app.layers.set_active"]
 *   ROWS -->|"eye, lock"| FLAGS["board.layer.set_hidden, set_locked"]
 *   ROWS -->|"rename, drag, Alt Up or Down"| EDIT["board.layer.rename, arrange"]
 *   HEAD["Plus, bin"] --> ADD["board.layer.add, remove"]
 * ```
 */
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useRef,
  useState,
} from "react";
import { DEFAULT_LAYER_ID, type Layer } from "@notorious/protocol";
import { Nui } from "@notorious/ui/kit";
import {
  type BoardPanelProps,
  nextLayerName,
  type PageCall,
  sharedLayer,
  translate as translateCore,
  useBoardStore,
  useCanvasInset,
  useRowMotion,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./layersWords.ts";
import { dropCall, shownLine, stepCall } from "./layerDrop.ts";

/**
 * The data type a dragged layer row carries: its layer's name, read by nothing outside the panel.
 * It is not plain text, so dropping a row on the board is not taken for a note of text.
 */
export const LAYER_ROW_TYPE = "application/x-notorious-layer-row";

/**
 * Where a dragged row would land: above or below the row under the pointer.
 */
interface DropTarget {
  readonly id: string;
  readonly position: "before" | "after";
}

/**
 * The panel, while the board store says it is open. `layerOf` answers the layer a block is on as
 * drawn (its outermost holder's), by id.
 */
export function LayersPanel(props: BoardPanelProps): ReactNode {
  const open = useBoardStore((state) => state.layersOpen);
  return open ? <OpenPanel {...props} /> : null;
}

/**
 * The open panel.
 */
function OpenPanel(props: BoardPanelProps): ReactNode {
  const translate = useTranslate();
  const layers = useBoardStore((state) => state.layers);
  const active = useBoardStore((state) => state.activeLayer);
  const selection = useBoardStore((state) => state.selection);
  const panel = useRef<HTMLElement>(null);
  useCanvasInset(props.insets, "layers", "right", panel, props.surface);
  const rows = [...layers].reverse();
  const held = sharedLayer(selection, props.layerOf);
  const added = nextLayerName(layers);
  const run = props.run;
  return (
    <Nui.DockedPanel
      closeLabel={translateCore("u.close")}
      panelRef={panel}
      name="layers-panel"
      title={translate("lay.layers")}
      width="list"
      actions={
        <Nui.Button
          variant="ghost"
          size="icon-sm"
          icon="plus"
          label={translate("lay.new")}
          disabled={added === null}
          onClick={() => {
            if (added !== null) run({ command: "board.layer.add", input: { name: added } });
          }}
        />
      }
      onClose={() => run({ command: "app.layers.toggle", input: { visible: false } })}
    >
      <LayerRows rows={rows} active={active} held={held} run={run} />
    </Nui.DockedPanel>
  );
}

/**
 * Moves the keyboard to the row `step` rows away from the one holding it, Up and Down.
 */
function stepFocus(event: KeyboardEvent<HTMLElement>): void {
  if (event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-layer-row]")];
  const at = rows.findIndex((row) => row.contains(document.activeElement));
  const next = rows[at + (event.key === "ArrowUp" ? -1 : 1)];
  const target = next?.querySelector<HTMLElement>("button, a");
  if (target === undefined || target === null) return;
  event.preventDefault();
  target.focus();
}

/**
 * A layer row's key: its layer's id.
 */
function layerKey(layer: Layer): string {
  return layer.id;
}

/**
 * The rows from the top down, each dragged to restack it.
 */
function LayerRows(
  props: {
    readonly rows: readonly Layer[];
    readonly active: string;
    readonly held: string | null;
    readonly run: (call: PageCall) => void;
  },
): ReactNode {
  const { rows, run } = props;
  const [dragged, setDragged] = useState<string | null>(null);
  const [drop, setDrop] = useState<DropTarget | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const list = useRef<HTMLUListElement | null>(null);
  // A layer added fades in, one deleted fades out, one restacked glides (§4.7.4).
  useRowMotion(list, rows, layerKey, "data-layer-row");
  const end = () => {
    setDragged(null);
    setDrop(null);
  };
  // A drop restacks the dragged layer at the place the line shows.
  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const call = dragged === null || drop === null
      ? null
      : dropCall(rows, dragged, drop.id, drop.position);
    end();
    if (call !== null) run(call);
  };
  // The line is worked out once, for the row under the pointer alone.
  const line = shownLine(rows, dragged, drop);
  return (
    <ul
      ref={list}
      aria-label={translate("lay.fromTop")}
      className="relative flex min-h-0 flex-1 flex-col gap-[var(--space-1)] overflow-y-auto"
      onKeyDown={stepFocus}
      onDrop={onDrop}
      onDragOver={(event) => event.preventDefault()}
    >
      {rows.map((layer) => (
        <LayerRow
          key={layer.id}
          layer={layer}
          active={layer.id === props.active}
          held={layer.id === props.held}
          editing={layer.id === editing}
          dragged={layer.id === dragged}
          drop={line?.id === layer.id ? line.position : "none"}
          run={run}
          onEdit={(on) => setEditing(on ? layer.id : null)}
          onDragStart={() => setDragged(layer.id)}
          onDragOver={(position) => setDrop({ id: layer.id, position })}
          onDragEnd={end}
          onMove={(direction) => {
            const call = stepCall(rows, layer.id, direction);
            if (call !== null) run(call);
          }}
        />
      ))}
    </ul>
  );
}

/**
 * The row is the box its buttons are placed in: the name is one button and the eye, lock and bin
 * sit beside it, over its end, never inside it (a button holding buttons is nested interactive,
 * #2635).
 */
const ROW: CSSProperties = Object.freeze({ position: "relative" });

/**
 * The name's button leaves the room the three `control-sm` buttons take at its end.
 */
const ROW_NAME: CSSProperties = Object.freeze({
  paddingInlineEnd: "calc(var(--control-sm) * 3 + var(--space-1))",
});

/**
 * The eye, lock and bin, centered on the row's end, `space-1` in.
 */
const ROW_CONTROLS: CSSProperties = Object.freeze({
  position: "absolute",
  insetBlock: 0,
  insetInlineEnd: "var(--space-1)",
  display: "flex",
  alignItems: "center",
});

/**
 * One layer's row: its name, the dot for the selection's layer, and the eye, lock and bin.
 */
function LayerRow(
  props: {
    readonly layer: Layer;
    readonly active: boolean;
    readonly held: boolean;
    readonly editing: boolean;
    readonly dragged: boolean;
    readonly drop: "none" | "before" | "after";
    readonly run: (call: PageCall) => void;
    readonly onEdit: (on: boolean) => void;
    readonly onDragStart: () => void;
    readonly onDragOver: (position: "before" | "after") => void;
    readonly onDragEnd: () => void;
    readonly onMove: (direction: 1 | -1) => void;
  },
): ReactNode {
  const { layer, run } = props;
  const name = layer.name;
  return (
    <li
      data-layer-row={layer.id}
      style={ROW}
      draggable={!props.editing}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData(LAYER_ROW_TYPE, name);
        props.onDragStart();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        const box = event.currentTarget.getBoundingClientRect();
        props.onDragOver(event.clientY < box.top + box.height / 2 ? "before" : "after");
      }}
      onDragEnd={props.onDragEnd}
      onDoubleClick={() => props.onEdit(true)}
      onKeyDown={(event) => {
        if (event.key !== "F2" || props.editing) return;
        event.preventDefault();
        props.onEdit(true);
      }}
    >
      <Nui.SidebarItem
        label={name}
        {...(props.held ? { tone: "signal" as const } : { icon: "none" })}
        active={props.active}
        editing={props.editing}
        dragging={props.dragged}
        dropPosition={props.drop}
        reveal="always"
        data-hidden={layer.hidden ? "true" : "false"}
        data-locked={layer.locked ? "true" : "false"}
        onClick={() => run({ command: "app.layers.set_active", input: { layer: name } })}
        onRename={(to) => {
          props.onEdit(false);
          if (to !== name) run({ command: "board.layer.rename", input: { name, to } });
        }}
        onRenameCancel={() => props.onEdit(false)}
        onMove={props.onMove}
        style={ROW_NAME}
      />
      {props.editing ? null : (
        <div style={ROW_CONTROLS}>
          <LayerControls layer={layer} run={run} />
        </div>
      )}
    </li>
  );
}

/**
 * A layer's eye, lock and bin; Default's are dimmed, as it is always shown, never locked and
 * never removed.
 */
function LayerControls(
  props: { readonly layer: Layer; readonly run: (call: PageCall) => void },
): ReactNode {
  const { layer, run } = props;
  const name = layer.name;
  const fixed = layer.id === DEFAULT_LAYER_ID;
  // A disabled button takes no pointer, so the reason sits on the row of buttons around it.
  return (
    <span
      className="flex items-center"
      title={fixed ? translate("lay.defaultFixed") : undefined}
      data-layer-controls=""
    >
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon={layer.hidden ? "eye-off" : "eye"}
        label={translate(layer.hidden ? "lay.show" : "lay.hide", { name })}
        aria-pressed={layer.hidden}
        disabled={fixed}
        onClick={() =>
          run({ command: "board.layer.set_hidden", input: { name, hidden: !layer.hidden } })}
      />
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="lock"
        label={translate(layer.locked ? "lay.unlock" : "lay.lock", { name })}
        aria-pressed={layer.locked}
        className={layer.locked ? "" : "opacity-[var(--opacity-dimmed)]"}
        disabled={fixed}
        onClick={() =>
          run({ command: "board.layer.set_locked", input: { name, locked: !layer.locked } })}
      />
      <Nui.Button
        variant="ghost"
        size="icon-sm"
        icon="trash"
        label={translate("lay.remove", { name })}
        disabled={fixed}
        onClick={() => run({ command: "board.layer.remove", input: { name } })}
      />
    </span>
  );
}

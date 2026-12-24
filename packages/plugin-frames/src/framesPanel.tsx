/**
 * @module
 * The Frames panel (#104): every frame on the board in one list at the right of the board, the
 * frames inside a frame indented under it and each level in the board's order of frames
 * (the core's `frameRows`, #139), as the reference whiteboard's Frames panel lists them. A click on a row selects the frame and
 * fits the view to it; Ctrl or Shift with the click adds it to the selection or takes it out; a
 * double click or F2 renames it in place; the row's More menu hides or shows its content, adds a
 * frame after it, exports it, copies a link to it (#1309) or deletes it, and closes when its frame
 * leaves the board. List or Thumbnails above the rows switches between names only and
 * a picture of each frame over its name (`app.frames.view`), the pictures painted only for the rows
 * in view (frameThumbnails.ts). Dragging a row, or Alt with Up or Down, moves it in the order;
 * dragging a selected row moves every selected frame of its level with it, a line shows where
 * they land, and Escape puts them back. The selected frames' rows are shown current. Past 200
 * frames only the rows in view are drawn. Every change runs a registered command, so the panel
 * does nothing an agent cannot. It is the frames plugin's docked panel (`boardPanels`, ADR-0399):
 * the board hands it its frames and what their pictures are painted with (`BoardPanelProps.frames`),
 * never its controller, and with the plugin off it is not drawn.
 *
 * ```mermaid
 * flowchart LR
 *   BOARD["BoardPanelProps.frames: frames(), on each frame change"] --> ROWS["Rows, nested, in reading order"]
 *   ROWS -->|"click"| SHOW["app.frame.show"]
 *   ROWS -->|"Ctrl or Shift click"| SELECT["board.selection.add, remove"]
 *   ROWS -->|"rename"| RENAME["board.block.rename"]
 *   ROWS -->|"More"| MENU["board.frame.hide, show; app.frame.add_after; app.export.open"]
 *   MENU --> MORE["app.selection.copy_link with ids; board.block.remove"]
 *   ROWS -->|"drag, Alt Up or Down"| ORDER["board.frame.reorder"]
 *   SWITCH["List or Thumbnails"] --> VIEW["app.frames.view"] --> PICTURES["FrameThumbnails.want(rows in view)"]
 * ```
 */
import {
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Nui } from "@notorious/ui/kit";
import {
  type BoardFrames,
  type BoardPanelProps,
  type CanvasInsets,
  type FrameRow,
  type MenuEntry,
  type PageCall,
  PopupMenu,
  rowButtons,
  translate as translateCore,
  useBoardStore,
  useCanvasInset,
  useRowMotion,
} from "@notorious/app/plugin";
import { translate, useTranslate } from "./framesWords.ts";
import { draggedFrames, dropCall, stepCall } from "./frameRowMoves.ts";
import { THUMBNAIL_BOX, thumbnailsOf } from "./frameThumbnails.ts";

/**
 * The data type a dragged row carries: its frame's id, read by nothing outside the panel.
 */
export const FRAME_ROW_TYPE = "application/x-notorious-frame-row";

/**
 * Past this many frames only the rows in view are drawn.
 */
export const VIRTUAL_ROWS_FROM = 200;

/**
 * A row's height with the gap under it, in pixels: the kit's SidebarItem is 40 high, `space-1`
 * apart.
 */
export const ROW_PITCH = 44;

/**
 * A row's height with the gap under it in the Thumbnails view, in pixels: the picture, a `space-1`
 * gap, the 40 high row and the list's gap.
 */
export const THUMBNAIL_ROW_PITCH = THUMBNAIL_BOX.height + 4 + 40 + 8;

/**
 * How many rows above and below the view are drawn too, so a fast scroll shows no gap.
 */
const OVERSCAN = 8;

/**
 * The deepest a row is indented: the kit's SidebarItem takes depths 0 to 4.
 */
const DEEPEST = 4;

/**
 * The panel docked at the board's edge, while the board store says it is open.
 */
export function FramesPanel(props: BoardPanelProps): ReactNode {
  const open = useBoardStore((state) => state.framesOpen);
  return open && props.frames !== null
    ? (
      <OpenFramesPanel
        insets={props.insets}
        surface={props.surface}
        run={props.run}
        source={props.frames}
        revision={props.framesRevision}
      />
    )
    : null;
}

/**
 * The open panel, drawn by FramesPanel while the board store says it is open.
 */
export function OpenFramesPanel(
  props: {
    readonly insets: CanvasInsets | null;
    readonly surface: RefObject<HTMLDivElement | null>;
    readonly run: (call: PageCall) => void;
    readonly source: BoardFrames;
    /**
     * Goes up each time the board's frames change, so the rows are read again then alone.
     */
    readonly revision: number;
  },
): ReactNode {
  const { source, revision, run } = props;
  const translate = useTranslate();
  const rows = useMemo(() => source.frames(), [source, revision]);
  const panel = useRef<HTMLElement>(null);
  useCanvasInset(props.insets, "frames", "right", panel, props.surface);
  return (
    <Nui.DockedPanel
      closeLabel={translateCore("u.close")}
      panelRef={panel}
      name="frames-panel"
      title={translate("frm.frames")}
      width="list"
      actions={rows.length === 0 ? null : (
        <Nui.Button
          variant="ghost"
          size="icon-sm"
          icon="play"
          label={translate("frm.present")}
          onClick={() => run({ command: "app.view.present", input: {} })}
        />
      )}
      {...(rows.length === 0 ? {} : { views: <ViewSwitch run={run} /> })}
      onClose={() => run({ command: "app.frames.toggle", input: { visible: false } })}
    >
      <div className="contents" data-frame-count={rows.length}>
        {rows.length === 0
          ? (
            <Nui.EmptyState
              icon="frame"
              title={translate("frm.none")}
              description={translate("frm.hint")}
              // Its one action arms the frame tool, as F does (§4.12).
              actions={rowButtons([translate("frm.addFrame")], {
                onAction: () => run({ command: "app.tool.set", input: { tool: "frame" } }),
              })}
            />
          )
          : <FrameRows rows={rows} run={run} source={source} />}
      </div>
    </Nui.DockedPanel>
  );
}

/**
 * The rows that show in a list scrolled to `top` with `height` pixels of room: every row for a
 * short list, else those in view and OVERSCAN either side.
 */
export function rowsInView(
  count: number,
  top: number,
  height: number,
  pitch: number = ROW_PITCH,
  from: number = VIRTUAL_ROWS_FROM,
): { readonly first: number; readonly last: number } {
  if (count <= from) return { first: 0, last: count };
  const safeTop = Number.isFinite(top) && top > 0 ? top : 0;
  const room = Number.isFinite(height) && height > 0 ? height : pitch * 20;
  const first = Math.max(0, Math.floor(safeTop / pitch) - OVERSCAN);
  const last = Math.min(count, Math.ceil((safeTop + room) / pitch) + OVERSCAN);
  return { first, last };
}

/**
 * Past this many frames the Thumbnails view draws only the rows in view, since each row holds a
 * picture.
 */
export const VIRTUAL_THUMBNAILS_FROM = 24;

/**
 * List or Thumbnails, above the rows: runs `app.frames.view`.
 */
function ViewSwitch(props: { readonly run: (call: PageCall) => void }): ReactNode {
  const view = useBoardStore((state) => state.framesView);
  return (
    <Nui.SegmentedControl
      size="sm"
      fullWidth
      label={translate("frm.showAs")}
      items={[
        { label: translate("frm.list"), value: "list", icon: "list" },
        { label: translate("frm.thumbnails"), value: "thumbnails", icon: "layout-grid" },
      ]}
      value={view}
      onValueChange={(value) =>
        props.run({
          command: "app.frames.view",
          input: { view: value === "thumbnails" ? "thumbnails" : "list" },
        })}
    />
  );
}

/**
 * The pictures of the rows `first` to `last` of `rows`, asked for while the Thumbnails view shows,
 * and their addresses as they arrive.
 */
function usePictures(
  source: BoardFrames,
  shown: boolean,
  rows: readonly FrameRow[],
  first: number,
  last: number,
): (id: string) => string | null {
  const thumbnails = shown && source.pictures !== undefined ? thumbnailsOf(source.pictures) : null;
  useSyncExternalStore(
    (listener) => thumbnails?.subscribe(listener) ?? (() => {}),
    () => thumbnails?.version ?? 0,
    () => 0,
  );
  const wanted = rows.slice(first, last).map((row) => row.id).join("\n");
  useEffect(() => {
    if (thumbnails !== null) thumbnails.want(wanted === "" ? [] : wanted.split("\n"));
  }, [thumbnails, wanted]);
  return (id) => thumbnails?.url(id) ?? null;
}

/**
 * A frame row's key: its frame's id.
 */
function frameKey(row: FrameRow): string {
  return row.id;
}

/**
 * The rows, the long list drawn only where it is in view.
 */
function FrameRows(
  props: {
    readonly rows: readonly FrameRow[];
    readonly run: (call: PageCall) => void;
    readonly source: BoardFrames;
  },
): ReactNode {
  const { rows, run } = props;
  const pictured = useBoardStore((state) => state.framesView) === "thumbnails";
  const selection = useBoardStore((state) => state.selection);
  const selected = useMemo(() => new Set(selection), [selection]);
  const [editing, setEditing] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ row: FrameRow; anchor: HTMLElement } | null>(null);
  const [scroll, setScroll] = useState({ top: 0, height: 0 });
  const [dragged, setDragged] = useState<readonly string[]>([]);
  const [drop, setDrop] = useState<FrameDrop | null>(null);
  const pitch = pictured ? THUMBNAIL_ROW_PITCH : ROW_PITCH;
  const from = pictured ? VIRTUAL_THUMBNAILS_FROM : VIRTUAL_ROWS_FROM;
  const { first, last } = rowsInView(rows.length, scroll.top, scroll.height, pitch, from);
  const virtual = rows.length > from;
  const picture = usePictures(props.source, pictured, rows, first, last);
  const list = useRef<HTMLUListElement | null>(null);
  // A frame new to the board fades in, one removed fades out, one reordered glides (§4.7.4).
  useRowMotion(list, rows, frameKey, "data-frame-row");
  const shown = liveMenu(menu, rows);
  // A menu whose frame has gone is put away, so the frame coming back does not reopen it.
  useEffect(() => {
    if (menu !== null && shown === null) setMenu(null);
  }, [menu, shown]);
  const endDrag = () => {
    setDragged([]);
    setDrop(null);
  };
  // A drop runs the reorder the line shows; a drag let go anywhere else, or Escape, changes nothing.
  const onDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    const call = drop === null ? null : dropCall(rows, dragged, drop.id, drop.position);
    endDrag();
    if (call !== null) run(call);
  };
  return (
    <>
      <ul
        ref={list}
        aria-label={translate("frm.inOrder")}
        className="relative flex min-h-0 flex-1 flex-col gap-[var(--space-1)] overflow-y-auto"
        onDrop={onDrop}
        onDragOver={(event) => {
          if (dragged.length === 0) return;
          event.preventDefault();
        }}
        onScroll={(event) =>
          setScroll({
            top: event.currentTarget.scrollTop,
            height: event.currentTarget.clientHeight,
          })}
      >
        {virtual
          ? <li aria-hidden="true" style={{ height: first * pitch, flexShrink: 0 }} />
          : null}
        {rows.slice(first, last).map((row) => (
          <FrameItem
            key={row.id}
            row={row}
            selected={selected.has(row.id)}
            editing={editing === row.id}
            dragged={dragged.includes(row.id)}
            picture={pictured ? picture(row.id) ?? "" : null}
            drop={drop?.id === row.id && dropCall(rows, dragged, row.id, drop.position) !== null
              ? drop.position
              : "none"}
            run={run}
            onEdit={(on) => setEditing(on ? row.id : null)}
            onMenu={(anchor) => setMenu({ row, anchor })}
            onDragStart={() => setDragged(draggedFrames(rows, row.id, selected))}
            onDragOver={(position) => setDrop({ id: row.id, position })}
            onDragEnd={endDrag}
            onMove={(direction) => {
              const call = stepCall(rows, row.id, direction);
              if (call !== null) run(call);
            }}
          />
        ))}
        {virtual
          ? (
            <li
              aria-hidden="true"
              style={{ height: (rows.length - last) * pitch, flexShrink: 0 }}
            />
          )
          : null}
      </ul>
      {shown === null ? null : (
        <PopupMenu
          label={translate("frm.actions", { name: shown.row.name })}
          entries={frameMenu(shown.row, run)}
          at={{ x: 0, y: 0 }}
          anchor={shown.anchor}
          placement="bottom-end"
          onClose={() => setMenu(null)}
        />
      )}
    </>
  );
}

/**
 * Where dragged rows would land: above or below the row under the pointer.
 */
interface FrameDrop {
  readonly id: string;
  readonly position: "before" | "after";
}

/**
 * The row menu that is open, or null once its frame has left the list, as when someone else
 * removes it while the menu is open (#1309): a menu for a frame no longer there closes.
 */
export function liveMenu<Menu extends { readonly row: Pick<FrameRow, "id"> }>(
  menu: Menu | null,
  rows: readonly Pick<FrameRow, "id">[],
): Menu | null {
  if (menu === null) return null;
  return rows.some((row) => row.id === menu.row.id) ? menu : null;
}

/**
 * A row's More menu: Hide or Show content, Add frame after, Export as image (#236), Copy link to
 * the frame alone, leaving the selection and the view as they are (#1309), and Delete with what it
 * holds.
 */
export function frameMenu(row: FrameRow, run: (call: PageCall) => void): MenuEntry[] {
  return [
    {
      label: translate(row.hidden ? "frm.showContent" : "frm.hideContent"),
      icon: row.hidden ? "eye" : "eye-off",
      run: () =>
        run({
          command: row.hidden ? "board.frame.show" : "board.frame.hide",
          input: { ids: [row.id] },
        }),
    },
    {
      label: translate("frm.addAfter"),
      icon: "plus",
      run: () => run({ command: "app.frame.add_after", input: { frame: row.id } }),
    },
    {
      label: translate("frm.exportImage"),
      icon: "download",
      run: () => run({ command: "app.export.open", input: { format: "png", blocks: [row.id] } }),
    },
    {
      label: translate("frm.copyLink"),
      icon: "link",
      run: () => run({ command: "app.selection.copy_link", input: { ids: [row.id] } }),
    },
    { label: "", separator: true },
    {
      label: translateCore("u.delete"),
      icon: "trash",
      danger: true,
      run: () => run({ command: "board.block.remove", input: { id: row.id, contents: true } }),
    },
  ];
}

/**
 * What a click on a row does: with Ctrl, Cmd or Shift it adds the frame to the selection or takes
 * it out; otherwise it goes to the frame.
 */
export function rowClick(
  row: FrameRow,
  selected: boolean,
  modifiers: { readonly ctrlKey: boolean; readonly metaKey: boolean; readonly shiftKey: boolean },
): PageCall {
  if (modifiers.ctrlKey || modifiers.metaKey || modifiers.shiftKey) {
    return {
      command: selected ? "board.selection.remove" : "board.selection.add",
      input: { ids: [row.id] },
    };
  }
  return { command: "app.frame.show", input: { frame: row.id } };
}

/**
 * One frame's row: its name, indented by how deep it sits, an eye when it hides its content, and
 * its More menu. It is dragged to move it in the order of frames.
 */
function FrameItem(
  props: {
    readonly row: FrameRow;
    readonly selected: boolean;
    readonly editing: boolean;
    readonly dragged: boolean;
    /**
     * The frame's picture in the Thumbnails view, "" while it is painted, null in the List view.
     */
    readonly picture: string | null;
    readonly drop: "none" | "before" | "after";
    readonly run: (call: PageCall) => void;
    readonly onEdit: (on: boolean) => void;
    readonly onMenu: (anchor: HTMLElement) => void;
    readonly onDragStart: () => void;
    readonly onDragOver: (position: "before" | "after") => void;
    readonly onDragEnd: () => void;
    readonly onMove: (direction: 1 | -1) => void;
  },
): ReactNode {
  const { row, run } = props;
  return (
    <li
      data-frame-row={row.id}
      data-hidden={row.hidden ? "true" : "false"}
      data-drop={props.drop}
      draggable={!props.editing}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        // A type of its own, so the board under the panel never reads the row as dropped text.
        event.dataTransfer.setData(FRAME_ROW_TYPE, row.id);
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
      {props.picture === null ? null : (
        <FramePicture
          url={props.picture}
          onClick={(event) => run(rowClick(row, props.selected, event))}
        />
      )}
      <Nui.SidebarItem
        label={row.name}
        icon="frame"
        depth={Math.min(row.depth, DEEPEST)}
        active={props.selected}
        editing={props.editing}
        dragging={props.dragged}
        dropPosition={props.drop}
        onMove={props.onMove}
        trailing={row.hidden
          ? <Nui.Icon name="eye-off" size="sm" label={translate("frm.hidden")} />
          : undefined}
        menu={() => {
          const anchor = document.activeElement;
          if (anchor instanceof HTMLElement) props.onMenu(anchor);
        }}
        menuLabel={translate("frm.moreAct", { name: row.name })}
        onClick={(event: MouseEvent<HTMLElement>) => run(rowClick(row, props.selected, event))}
        onRename={(to) => {
          props.onEdit(false);
          const title = to.trim();
          if (title !== row.name && title !== "") {
            run({ command: "board.block.rename", input: { id: row.id, title } });
          }
        }}
        onRenameCancel={() => props.onEdit(false)}
      />
    </li>
  );
}

/**
 * A frame's picture in the Thumbnails view, fitted to its box on the panel's muted ground: the
 * frame's icon until it is painted. A click on it does what a click on the row does.
 */
export function FramePicture(
  props: {
    readonly url: string;
    readonly onClick: (event: MouseEvent<HTMLElement>) => void;
  },
): ReactNode {
  const ready = props.url !== "";
  return (
    <div
      data-frame-picture={ready ? "ready" : "painting"}
      aria-hidden="true"
      onClick={props.onClick}
      className="mb-[var(--space-1)] flex items-center justify-center overflow-hidden rounded-md border border-border bg-muted"
      style={{ height: THUMBNAIL_BOX.height }}
    >
      {ready
        ? (
          <img
            src={props.url}
            alt=""
            draggable={false}
            className="max-h-full max-w-full object-contain"
          />
        )
        : <Nui.Icon name="frame" size="lg" />}
    </div>
  );
}

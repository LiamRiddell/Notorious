/**
 * @module
 * The Files popover of a table's held row (#1411, ADR-0331), drawn with the kit's parts: the row's
 * files in their order, each with its kind's glyph, its name, its size and whether it is the
 * cover, and Use as cover (a picture), Download and Remove beside it; Attach files on the right
 * under them. A file is moved by dragging it to another place in the list, or from the keyboard
 * with Up and Down on its handle, the handle keeping the keyboard as the file moves. Every action
 * is one registered command, so the popover shows what others and agents change while it is open.
 *
 * ```mermaid
 * flowchart LR
 *   DATA["filesData: the row's files"] --> LIST["A line a file"]
 *   LIST -->|"drag, Up, Down"| MOVE["board.table.row.file.move"]
 *   LIST -->|"Use as cover"| COVER["board.table.row.cover"]
 *   LIST -->|"Download"| SAVE["app.table.file.download"]
 *   LIST -->|"Remove"| REMOVE["board.table.row.file.remove"]
 *   DATA -->|"Attach files"| ATTACH["app.table.row.attach"]
 * ```
 */
import {
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { isPictureAsset, type RowFile } from "@notorious/model/blocks";
import { Nui } from "@notorious/ui/kit";
import { type PopoverProps } from "@notorious/app/plugin";
import { translate } from "./tablesWords.ts";
import {
  attachAction,
  attachRefused,
  coverAction,
  downloadAction,
  fileIcon,
  type FilesData,
  fileSize,
  moveAction,
  removeAction,
} from "./tableFileMenus.ts";

/**
 * The look of the popover: a card over the board, as the table's other popovers are.
 */
const PANEL_LOOK =
  "nui-float flex max-w-full flex-col gap-[var(--space-2)] p-[var(--space-3)] text-card-foreground " +
  "w-[var(--find-bar-width)]";

/**
 * The look of a file's handle: a narrow grip that shows the keyboard's ring.
 */
const HANDLE_LOOK =
  "flex h-[calc(var(--space-unit)*8)] w-[calc(var(--space-unit)*6)] shrink-0 cursor-grab items-center justify-center rounded-md " +
  "text-muted-foreground outline-none focus-visible:ring-[length:var(--focus-ring-width)] focus-visible:ring-ring";

/**
 * The drag type a file being moved in the list carries: never files, a link or text, so the board
 * under the popover never takes it for a drop of its own.
 */
export const FILE_DRAG = "application/x-notorious-row-file";

/**
 * Where a file is moved by the key pressed on its handle: one place up or down, or null for a key
 * that moves nothing.
 */
export function keyedPlace(key: string, at: number, count: number): number | null {
  if (key === "ArrowUp" && at > 0) return at - 1;
  if (key === "ArrowDown" && at < count - 1) return at + 1;
  return null;
}

/**
 * What a file's line hands up: a move from the keyboard, the place a drag is over, and a drop.
 */
interface LineEvents {
  readonly run: PopoverProps["run"];
  readonly onKeyMove: (asset: string, to: number) => void;
  readonly onDragOver: (at: number | null) => void;
  readonly onDropAt: (asset: string, at: number) => void;
  /**
   * The file of the list being dragged, set when its drag starts and let go when it ends: a drag
   * from anywhere else (files from another app) is never taken for a move.
   */
  readonly dragged: { current: string | null };
}

/**
 * A file's actions: Use as cover (a picture only), Download and Remove.
 */
function FileActions(
  props: { readonly data: FilesData; readonly file: RowFile; readonly run: LineEvents["run"] },
): ReactNode {
  const { data, file } = props;
  const picture = isPictureAsset(file.asset);
  const cover = file.cover === true;
  return (
    <>
      {cover ? <Nui.Badge size="sm" tone="info">{translate("table.coverBadge")}</Nui.Badge> : null}
      <Nui.Button
        size="icon-sm"
        variant="ghost"
        icon="star"
        label={translate(cover ? "table.removeCover" : "table.useAsCover")}
        aria-pressed={cover}
        disabled={!picture}
        {...(picture ? {} : { title: translate("table.onlyPictures") })}
        onClick={() => props.run(coverAction(data, file))}
      />
      <Nui.Button
        size="icon-sm"
        variant="ghost"
        icon="download"
        label={translate("table.download")}
        onClick={() => props.run(downloadAction(data, file.asset))}
      />
      <Nui.Button
        size="icon-sm"
        variant="ghost"
        icon="trash"
        label={translate("table.removeFile")}
        onClick={() => props.run(removeAction(data, file.asset))}
      />
    </>
  );
}

/**
 * The drag handlers of a file's line: it carries its blob as it is dragged, under a type of its
 * own, and takes a drop of another file of the list onto its place.
 */
function dragHandlers(asset: string, at: number, events: LineEvents) {
  return {
    draggable: true,
    onDragStart: (event: DragEvent<HTMLLIElement>) => {
      events.dragged.current = asset;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData(FILE_DRAG, asset);
    },
    onDragOver: (event: DragEvent<HTMLLIElement>) => {
      if (events.dragged.current === null) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      events.onDragOver(at);
    },
    onDrop: (event: DragEvent<HTMLLIElement>) => {
      const moved = events.dragged.current;
      if (moved === null) return;
      event.preventDefault();
      events.dragged.current = null;
      events.onDropAt(moved, at);
    },
    onDragEnd: () => {
      events.dragged.current = null;
      events.onDragOver(null);
    },
  };
}

/**
 * One file's line: its handle, its glyph, its name and size, and its actions.
 */
function FileLine(
  props: LineEvents & {
    readonly data: FilesData;
    readonly file: RowFile;
    readonly at: number;
    readonly hint: string;
    readonly over: boolean;
  },
): ReactNode {
  const { data, file, at } = props;
  return (
    <li
      data-row-file={file.asset}
      data-row-file-over={props.over ? "" : undefined}
      {...dragHandlers(file.asset, at, props)}
      className={`flex items-center gap-[var(--space-2)] rounded-md px-[var(--space-1)] py-[var(--space-1)] ${
        props.over ? "bg-accent" : ""
      }`}
    >
      <button
        type="button"
        data-row-file-handle={file.asset}
        aria-label={translate("table.fileHandle", { name: file.name })}
        aria-describedby={props.hint}
        className={HANDLE_LOOK}
        onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
          const to = keyedPlace(event.key, at, data.files.length);
          if (to === null) return;
          event.preventDefault();
          props.onKeyMove(file.asset, to);
        }}
      >
        <Nui.Icon name="grip-vertical" size="sm" />
      </button>
      <span aria-hidden="true" className="flex shrink-0 text-muted-foreground">
        <Nui.Icon name={fileIcon(file.asset)} size="sm" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span dir="auto" className="truncate text-small">{file.name}</span>
        <span className="text-caption text-muted-foreground">{fileSize(file.bytes)}</span>
      </span>
      <FileActions data={data} file={file} run={props.run} />
    </li>
  );
}

/**
 * The row's files in order, each a line, a drag over one lighting its place.
 */
function FileList(
  props: { readonly data: FilesData; readonly hint: string; readonly events: LineEvents },
): ReactNode {
  const [over, setOver] = useState<number | null>(null);
  const events: LineEvents = {
    ...props.events,
    onDragOver: setOver,
    onDropAt: (asset, at) => {
      setOver(null);
      props.events.onDropAt(asset, at);
    },
  };
  return (
    <ul
      aria-label={translate("table.files")}
      className="flex max-h-[calc(var(--space-unit)*80)] flex-col gap-[var(--space-1)] overflow-y-auto"
      onDragLeave={(event) => {
        const into = event.relatedTarget;
        if (!(into instanceof Node) || !event.currentTarget.contains(into)) setOver(null);
      }}
    >
      {props.data.files.map((file, at) => (
        <FileLine
          key={file.asset}
          data={props.data}
          file={file}
          at={at}
          hint={props.hint}
          over={over === at}
          {...events}
        />
      ))}
    </ul>
  );
}

/**
 * Keeps the keyboard on the handle of the file last moved from it, once the row shows it moved;
 * opened from the keyboard, the popover takes it on its first control.
 */
function useFileFocus(
  box: RefObject<HTMLDivElement | null>,
  keyboard: boolean,
  focus: string | null,
  files: readonly RowFile[],
): void {
  useEffect(() => {
    if (keyboard) box.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [box, keyboard]);
  useEffect(() => {
    if (focus === null) return;
    box.current?.querySelector<HTMLElement>(`[data-row-file-handle="${CSS.escape(focus)}"]`)
      ?.focus();
  }, [box, focus, files]);
}

/**
 * The Files popover: the held row's files in order, each with its actions, and Attach files on the
 * right under them. A file moved from the keyboard keeps the keyboard on its handle, and a screen
 * reader hears where it went.
 */
export function FilesPanel(props: PopoverProps & { readonly data: FilesData }): ReactNode {
  const { data } = props;
  const hint = useId();
  const box = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const dragged = useRef<string | null>(null);
  useFileFocus(box, props.keyboard, focus, data.files);
  const moveTo = (asset: string, to: number) => {
    const from = data.files.findIndex((each) => each.asset === asset);
    const file = data.files[from];
    if (file === undefined || from === to) return false;
    props.run(moveAction(data, asset, to));
    setSaid(
      translate("table.fileMoved", { name: file.name, place: to + 1, count: data.files.length }),
    );
    return true;
  };
  const events: LineEvents = {
    run: props.run,
    onKeyMove: (asset, to) => {
      if (moveTo(asset, to)) setFocus(asset);
    },
    onDragOver: () => {},
    onDropAt: (asset, to) => void moveTo(asset, to),
    dragged,
  };
  return (
    <div
      ref={box}
      role="group"
      aria-label={props.label}
      data-part="table-files"
      data-elevation="raised"
      className={PANEL_LOOK}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        props.onClose();
      }}
    >
      <FilesHeading data={data} />
      {data.files.length === 0
        ? (
          <p className="px-[var(--space-1)] text-small text-muted-foreground">
            {translate("table.noFiles")}
          </p>
        )
        : <FileList data={data} hint={hint} events={events} />}
      <p id={hint} className="sr-only">{translate("table.fileHandleHint")}</p>
      <p role="status" className="sr-only">{said}</p>
      <AttachFoot data={data} run={props.run} />
    </div>
  );
}

/**
 * The popover's heading: which row, and how many files it holds.
 */
function FilesHeading(props: { readonly data: FilesData }): ReactNode {
  return (
    <div className="flex items-center justify-between gap-[var(--space-2)] px-[var(--space-1)]">
      <span className="text-small font-semibold">
        {translate("table.filesOf", { row: props.data.place })}
      </span>
      <span className="text-caption text-muted-foreground">
        {translate("table.fileCount", { count: props.data.files.length })}
      </span>
    </div>
  );
}

/**
 * Attach files, on the right, dimmed with why on a full row.
 */
function AttachFoot(
  props: { readonly data: FilesData; readonly run: PopoverProps["run"] },
): ReactNode {
  const refused = attachRefused(props.data);
  return (
    <div className="flex items-center justify-between gap-[var(--space-2)]">
      <span className="px-[var(--space-1)] text-caption text-muted-foreground">
        {refused ?? ""}
      </span>
      <Nui.Button
        size="sm"
        icon="upload"
        data-part="table-files-attach"
        disabled={refused !== undefined}
        onClick={() => props.run(attachAction(props.data))}
      >
        {translate("table.attachFiles")}
      </Nui.Button>
    </div>
  );
}

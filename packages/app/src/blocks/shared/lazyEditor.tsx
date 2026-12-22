/**
 * @module
 * A kind's editor loaded on first use (#95, ADR-0122). Its module, and CodeMirror's view with it,
 * is imported with `import()` the first time an edit opens on the kind, or earlier when the board
 * is idle (`preload`), and kept: every later edit draws it at once. While it loads, or when the
 * import was refused, the edit shows the kind's read-only card; the next edit tries the import
 * again. A refusal is written to the page's log once, and the edit says so on screen: a notice
 * under the card, "Editing could not start", with Try again (the second script that carries
 * CodeMirror may have been refused, ADR-0167). The board keeps working and nothing typed is lost.
 *
 * ```mermaid
 * flowchart LR
 *   IDLE["idle"] -->|"load()"| LOADING["loading: read-only card"]
 *   LOADING -->|resolved| READY["ready: the editor"]
 *   LOADING -->|rejected| FAILED["failed: read-only card"]
 *   FAILED -->|"next edit: load()"| LOADING
 * ```
 */
import { type ComponentType, type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";
import { DOM_PLAYER, InputHold, whenEditing } from "../../heldInput.ts";
import { Nui } from "@notorious/ui/kit";
import { useTranslate } from "../../language.ts";
import { BLOCK_FAILURES } from "../blockFailures.ts";
import type { BlockEditorProps } from "./editingContract.ts";
import type { CardBodyProps } from "./contract.ts";

/**
 * Where a module's import has got to.
 */
export type LoadStatus = "idle" | "loading" | "ready" | "failed";

/**
 * A module imported once, on first use, and kept.
 */
export interface ModuleLoader<T> {
  /**
   * The module, once it has loaded.
   */
  current(): T | undefined;
  status(): LoadStatus;
  /**
   * Imports the module unless it has loaded or is loading; a refused import is tried again.
   * Answers the module, or undefined when the import was refused. Never rejects.
   */
  load(): Promise<T | undefined>;
  subscribe(listener: () => void): () => void;
}

/**
 * A loader for the module `load` imports; `what` names it in the page's log.
 */
export function moduleLoader<T>(what: string, load: () => Promise<T>): ModuleLoader<T> {
  let status: LoadStatus = "idle";
  let module: T | undefined;
  let pending: Promise<T | undefined> | null = null;
  const listeners = new Set<() => void>();
  const tell = () => {
    for (const listener of [...listeners]) listener();
  };
  const start = async (): Promise<T | undefined> => {
    try {
      module = await load();
      status = "ready";
      return module;
    } catch (thrown) {
      status = "failed";
      BLOCK_FAILURES.record("load", what, "", thrown);
      return undefined;
    } finally {
      pending = null;
      tell();
    }
  };
  return {
    current: () => module,
    status: () => status,
    load: () => {
      if (status === "ready") return Promise.resolve(module);
      if (pending !== null) return pending;
      status = "loading";
      pending = start();
      tell();
      return pending;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/**
 * The read-only card with a notice under it that says editing could not start, and Try again. The
 * notice floats below the card, so the card keeps its size and the board does not move.
 */
export function EditorUnavailable(
  props: { readonly card: ReactNode; readonly retry: () => void },
): ReactNode {
  const translate = useTranslate();
  return (
    <div className="relative" data-editor-unavailable="">
      {props.card}
      <div
        className="pointer-events-auto absolute start-0 top-full mt-[var(--space-2)] w-max max-w-[var(--field-popover-width)]"
        data-edit-keep=""
      >
        <Nui.Notice
          tone="danger"
          icon
          title={translate("editor.failTitle")}
          action={translate("editor.retry")}
          onAction={props.retry}
        >
          {translate("editor.failBody")}
        </Nui.Notice>
      </div>
    </div>
  );
}

/**
 * Holds the keys typed while an edit's editor loads (#2053), so none runs as a shortcut, and
 * types them into the editor once it has loaded and taken focus. An edit that closes first drops
 * them with it.
 */
function useTypingHeld(kind: string, ready: boolean): void {
  const hold = useRef<InputHold | null>(null);
  useEffect(() => {
    if (ready) return;
    const held = new InputHold();
    hold.current = held;
    // Listening stops when the editor is ready; what was held stays to be typed into it.
    return held.start(globalThis, false);
  }, [ready]);
  // An edit closed before its editor loaded takes what was typed for it away with it.
  useEffect(() => () => hold.current?.drop(), []);
  useEffect(() => {
    const held = hold.current;
    if (!ready || held === null || held.held.length === 0) return;
    hold.current = null;
    held.handTo(kind);
    void whenEditing(DOM_PLAYER).then(() => held.playTo(kind, DOM_PLAYER)).catch(
      (error: unknown) => reportError(error),
    );
  }, [ready]);
}

/**
 * A kind's editor, loaded on first use: the component the view names as its `Editor`, and how to
 * load it ahead of the first edit.
 */
export interface LazyEditing {
  readonly Editor: ComponentType<BlockEditorProps>;
  preload(): Promise<void>;
}

/**
 * The editor `load` imports for `kind`, drawn as the kind's read-only `Card` until it has loaded.
 */
export function lazyEditing(
  kind: string,
  load: () => Promise<ComponentType<BlockEditorProps>>,
  Card: ComponentType<CardBodyProps>,
): LazyEditing {
  const loader = moduleLoader(`${kind} editor`, load);
  function LazyEditor(props: BlockEditorProps): ReactNode {
    const status = useSyncExternalStore(loader.subscribe, loader.status, loader.status);
    // An edit opening before the editor has loaded, or after a refused import, asks for it.
    useEffect(() => {
      if (status === "idle" || status === "failed") void loader.load();
    }, []);
    useTypingHeld(kind, status === "ready");
    const Editor = loader.current();
    if (Editor !== undefined) return <Editor {...props} />;
    const card = <Card block={props.block} results={props.results} />;
    return status === "failed"
      ? <EditorUnavailable card={card} retry={() => void loader.load()} />
      : card;
  }
  return Object.freeze({
    Editor: LazyEditor,
    preload: async () => {
      await loader.load();
    },
  });
}

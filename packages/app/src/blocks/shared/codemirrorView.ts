/**
 * @module
 * CodeMirror's view as the editors use it (ADR-0167): the values, taken from the second script
 * (or the direct import in tests and Storybook). The module waits for the load with a top-level
 * await, so a module that imports it is evaluated only once CodeMirror is in hand. Only modules
 * the page brings in on first use may import it: one in the first script's static graph would
 * hold the whole page back until the second script arrived (`deno task bundle:size` and the page graph test check this).
 * Types come from `@codemirror/view` with `import type`, which costs nothing.
 */
import type * as View from "@codemirror/view";
import { loadCodemirror } from "../../codemirror/host.ts";

const { view } = await loadCodemirror();

/**
 * The editor view class: one per field, drawn into the card.
 * Taken from the second script, as `view.EditorView`.
 */
export const EditorView: typeof View.EditorView = view.EditorView;
/**
 * The instance type of {@link EditorView}.
 */
export type EditorView = View.EditorView;
/**
 * Decorations: the marks, the line looks and the results drawn in a field.
 * Taken from the second script, as `view.Decoration`.
 */
export const Decoration: typeof View.Decoration = view.Decoration;
/**
 * The instance type of {@link Decoration}.
 */
export type Decoration = View.Decoration;
/**
 * View plugins: what a field runs on every update.
 * Taken from the second script, as `view.ViewPlugin`.
 */
export const ViewPlugin: typeof View.ViewPlugin = view.ViewPlugin;
/**
 * The instance type of {@link ViewPlugin}.
 */
export type ViewPlugin<Value extends View.PluginValue> = View.ViewPlugin<Value>;
/**
 * The base of a widget drawn inside a field, such as a result.
 * Taken from the second script, as `view.WidgetType`.
 */
export const WidgetType: typeof View.WidgetType = view.WidgetType;
/**
 * The instance type of {@link WidgetType}.
 */
export type WidgetType = View.WidgetType;
/**
 * The extension that highlights the line the caret is on.
 * Taken from the second script, as `view.highlightActiveLine`.
 */
export const highlightActiveLine: typeof View.highlightActiveLine = view.highlightActiveLine;
/**
 * The facet that binds keys to commands in a field.
 * Taken from the second script, as `view.keymap`.
 */
export const keymap: typeof View.keymap = view.keymap;
/**
 * The extension that draws a field's hint while it is empty.
 * Taken from the second script, as `view.placeholder`.
 */
export const placeholder: typeof View.placeholder = view.placeholder;
/**
 * The facet that shows a tooltip, such as the word suggestions.
 * Taken from the second script, as `view.showTooltip`.
 */
export const showTooltip: typeof View.showTooltip = view.showTooltip;
/**
 * The gutter of line numbers beside a field whose lines are counted: a Mermaid diagram's source,
 * whose problems are named by line (#1412).
 * Taken from the second script, as `view.lineNumbers`.
 */
export const lineNumbers: typeof View.lineNumbers = view.lineNumbers;

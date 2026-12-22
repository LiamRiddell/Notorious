/**
 * @module
 * The diagrams plugin's commands (#1263, ADR-0334, ADR-0391, #1905): `board.mermaid.export`, which
 * answers an agent one Mermaid diagram as its drawing, a picture of its card or its source, and
 * `board.mermaid.check`, which says whether a source reads, with the problem by line and column,
 * before any block is placed. The core answers them, through the window's painting for SVG and PNG (`imageRequests.ts`, kept the core's
 * with the export extras plugin's commands, ADR-0375), and reads its input from
 * `@notorious/commands`, since the core reads it before it asks a window for any picture. Data
 * only, read by the core, its MCP gateway and the page alike, so this file imports nothing but the
 * command interface. A diagram is added and edited by the board's own commands (`board.block.add`
 * with kind `mermaid`, the text commands), which the registry refuses for the kind while the
 * plugin is off.
 */
import {
  CHECK_DIAGRAM_INPUT,
  type CommandPlugin,
  EXPORT_DIAGRAM_INPUT,
  object,
  type RenderCommand,
  type ViewCommand,
} from "@notorious/commands";

/**
 * `board.mermaid.export`, answered by the core.
 */
export const EXPORT_DIAGRAM: RenderCommand = Object.freeze({
  kind: "render",
  name: "board.mermaid.export",
  title: "Export a Mermaid diagram",
  description: "Answers one Mermaid diagram as a file, as a person's Export saves it (#1263): " +
    "svg its drawing as SVG text with its size, drawn by the window showing the board with " +
    "no script and no outside address in it; png a picture of its card, painted as " +
    "board.export.image paints it; mmd its Mermaid source, which needs no window. It writes " +
    "no file. A block that is no Mermaid diagram is refused invalid, one not on the board " +
    "missing; a source Mermaid cannot draw is refused invalid with Mermaid's words and the " +
    "line; for svg or png with no window showing the board this is refused no_board. " +
    "board.block.read answers the same source as the diagram's text.",
  effect: "read",
  input: EXPORT_DIAGRAM_INPUT,
});

/**
 * `board.mermaid.check`, answered by the core through the window showing the board.
 */
export const CHECK_DIAGRAM: RenderCommand = Object.freeze({
  kind: "render",
  name: "board.mermaid.check",
  title: "Check a Mermaid source",
  description: "Says whether a Mermaid source reads, before any block is placed (#1905, " +
    "ADR-0466): the type of diagram it opens with and the problems Mermaid finds, each with " +
    "its message and the line and column when Mermaid names them, the same words the diagram's " +
    "editor shows. It places nothing and writes nothing. The source is at most 50,000 " +
    "characters; an empty one, a longer one and one that holds a script tag, a javascript: " +
    "address or an event attribute are refused invalid by name before any window is asked. " +
    "The diagram library draws only in a window, so with no window able to draw the board this " +
    "is refused no_board.",
  effect: "read",
  input: CHECK_DIAGRAM_INPUT,
});

/**
 * `app.mermaid.copy_source`: copies the selected diagrams' Mermaid source to the clipboard, as the
 * menu's Copy source row does (#1905). A view command, run on the person's screen, so it is not an
 * agent's tool; an agent reads a diagram's source with `board.block.read`.
 */
export const COPY_SOURCE: ViewCommand = Object.freeze({
  kind: "view",
  name: "app.mermaid.copy_source",
  title: "Copy a diagram's source",
  description: "Copies the Mermaid source of the selected diagrams to the clipboard as plain " +
    "text, a blank line between diagrams, exactly as stored. A selection with no diagram copies " +
    "nothing and says so.",
  effect: "read",
  input: object({}),
});

/**
 * What the diagrams plugin hands the command registry of every process (ADR-0364).
 */
export const DIAGRAMS_COMMANDS: CommandPlugin = Object.freeze({
  plugin: "diagrams",
  commands: Object.freeze([EXPORT_DIAGRAM, CHECK_DIAGRAM, COPY_SOURCE]),
});

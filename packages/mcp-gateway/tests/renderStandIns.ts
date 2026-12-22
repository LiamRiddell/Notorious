/**
 * @module
 * Stand-ins for the export extras plugin's render commands (`board.clipboard.copy_image`,
 * `board.export.image`, `board.export.pdf`), which its package declares and the app composes
 * (`@notorious/plugin-export-extras`, ADR-0364), and for the diagrams plugin's
 * `board.mermaid.export` and `board.mermaid.check` (`@notorious/plugin-diagrams`, ADR-0391). No package under `packages/` imports a plugin
 * package, so the gateway's tests hand its registry these, made from the inputs the core owns; the
 * plugin's own commands are tested in its package and through the app's composition.
 */
import {
  CHECK_DIAGRAM_INPUT,
  type CommandPlugin,
  type CommandRegistry,
  COPY_IMAGE_BLOCKS_INPUT,
  createRegistry,
  EXPORT_DIAGRAM_INPUT,
  EXPORT_IMAGE_INPUT,
  type RenderCommand,
} from "@notorious/commands";

/**
 * One render command that reads `input`.
 */
function render(name: string, input: RenderCommand["input"]): RenderCommand {
  return { kind: "render", name, title: name, description: name, effect: "read", input };
}

/**
 * The export extras plugin's render commands, as the gateway reads them.
 */
export const RENDER_STAND_INS: CommandPlugin = Object.freeze({
  plugin: "exportExtras",
  commands: Object.freeze([
    render("board.clipboard.copy_image", COPY_IMAGE_BLOCKS_INPUT),
    render("board.export.image", EXPORT_IMAGE_INPUT),
    render("board.export.pdf", EXPORT_IMAGE_INPUT),
  ]),
});

/**
 * The diagrams plugin's render command, as the gateway reads it.
 */
export const DIAGRAM_STAND_INS: CommandPlugin = Object.freeze({
  plugin: "diagrams",
  commands: Object.freeze([
    render("board.mermaid.export", EXPORT_DIAGRAM_INPUT),
    render("board.mermaid.check", CHECK_DIAGRAM_INPUT),
  ]),
});

/**
 * A registry of every shared command and the stand-ins, every plugin on.
 */
export function renderRegistry(): CommandRegistry {
  return createRegistry([RENDER_STAND_INS, DIAGRAM_STAND_INS]);
}

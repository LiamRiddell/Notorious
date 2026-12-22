/**
 * @module
 * The page's one diagram renderer (#1263, ADR-0334): Mermaid's adapter behind the diagram
 * interface, made once for the page, so Mermaid is loaded and configured once however many boards
 * the page opens. The rest of the app takes it as a `DiagramRenderer`, never as Mermaid.
 */
import type { DiagramRenderer } from "@notorious/diagrams";
import { MermaidRenderer } from "@notorious/diagrams/mermaid";

/**
 * The renderer every board on this page draws its diagrams with.
 */
export const PAGE_DIAGRAM_RENDERER: DiagramRenderer = new MermaidRenderer();

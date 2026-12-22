/**
 * @module
 *
 * The real Mermaid parser, for the relationship format measurement (#1262) to prove its Mermaid
 * text is valid and says what the board says. Mermaid is loaded from npm only when this runs, so
 * it is no dependency of the workspace; it sanitizes labels with DOMPurify, which needs a window
 * when it loads, so a linkedom document stands in for one. What Mermaid parsed is read back
 * through schemas: the diagram type, the nodes, every edge and what each subgraph holds.
 *
 * ```mermaid
 * flowchart LR
 *   LINKEDOM["linkedom window"] --> MERMAID["mermaid from npm"]
 *   TEXT["flowchart text"] --> MERMAID
 *   MERMAID --> DB["flowchart database"]
 *   DB --> PARSED["ParsedFlowchart, read through schemas"]
 * ```
 */
import { fieldsOf, type Infer, list, optional, read, text } from "@notorious/validation";
import { NotFoundError } from "@notorious/validation/errors";

/**
 * The npm packages the Mermaid text is parsed with: Mermaid itself, and a document for the
 * sanitizer it runs its labels through.
 */
export const MERMAID_PACKAGES = Object.freeze({
  mermaid: "npm:mermaid@11.12.0",
  document: "npm:linkedom@0.18.12",
});

/**
 * One edge as Mermaid parsed it: its ends, its arrow type (`arrow_point`,
 * `double_arrow_point`, `arrow_open`), its stroke (`normal`, `dotted`), its label, and its id:
 * the alias written before `@` (`a k@--> b`, as the relationship reads write it, #1274), or one
 * Mermaid made up.
 */
const PARSED_EDGE = fieldsOf({
  start: text({ max: 64 }),
  end: text({ max: 64 }),
  type: text({ max: 64 }),
  stroke: text({ max: 64 }),
  text: text({ max: 10_000 }),
  id: optional(text({ max: 200 })),
});

/**
 * One subgraph as Mermaid parsed it: its id and the ids it holds directly.
 */
const PARSED_SUBGRAPH = fieldsOf({
  id: text({ max: 64 }),
  nodes: list(text({ max: 64 }), { max: 1_000_000 }),
});

/**
 * What Mermaid parsed from a flowchart.
 */
export interface ParsedFlowchart {
  readonly type: string;
  readonly vertices: readonly string[];
  readonly edges: readonly Infer<typeof PARSED_EDGE>[];
  readonly subgraphs: readonly Infer<typeof PARSED_SUBGRAPH>[];
}

/**
 * A property of a value from the library, or a thrown error naming it when it is no function.
 */
function method(value: unknown, name: string): (...values: unknown[]) => unknown {
  const found: unknown = Reflect.get(Object(value), name);
  if (typeof found !== "function") throw new NotFoundError({ message: `mermaid has no ${name}` });
  return (...values) => Reflect.apply(found, value, values);
}

/**
 * Gives Mermaid the window its sanitizer needs, from linkedom.
 */
async function standInWindow(): Promise<void> {
  const document: unknown = await import(MERMAID_PACKAGES.document);
  const page = method(document, "parseHTML")("<!doctype html><html></html>");
  const window: unknown = Reflect.get(Object(page), "window");
  Reflect.set(globalThis, "window", window);
  Reflect.set(globalThis, "document", Reflect.get(Object(window), "document"));
}

/**
 * Loads the real Mermaid parser and answers a function that parses a flowchart with it: it
 * resolves with what Mermaid parsed, and rejects with Mermaid's own error for a text it refuses.
 */
export async function mermaidParser(): Promise<(text: string) => Promise<ParsedFlowchart>> {
  await standInWindow();
  const loaded: unknown = await import(MERMAID_PACKAGES.mermaid);
  const mermaid: unknown = Reflect.get(Object(loaded), "default");
  // A board's diagram is far past Mermaid's drawing limits, which a parse need not keep.
  method(mermaid, "initialize")({ startOnLoad: false, maxEdges: 10_000_000 });
  const api: unknown = Reflect.get(Object(mermaid), "mermaidAPI");
  return async (source) => {
    await method(mermaid, "parse")(source);
    const diagram: unknown = await method(api, "getDiagramFromText")(source);
    const database: unknown = Reflect.get(Object(diagram), "db");
    const vertices: unknown = method(database, "getVertices")();
    const keys = vertices instanceof Map ? [...vertices.keys()].map(String) : [];
    return {
      type: String(Reflect.get(Object(diagram), "type")),
      vertices: keys,
      edges: read(list(PARSED_EDGE, { max: 10_000_000 }), method(database, "getEdges")()),
      subgraphs: read(
        list(PARSED_SUBGRAPH, { max: 1_000_000 }),
        method(database, "getSubGraphs")(),
      ),
    };
  };
}

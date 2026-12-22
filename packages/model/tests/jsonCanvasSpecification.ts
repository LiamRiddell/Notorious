/**
 * @module
 * JSON Canvas 1.0 (https://jsoncanvas.org/spec/1.0/) as a schema, for tests that check an export
 * is a file other tools read. Fields the spec does not name are left unread, as the spec lets a
 * file carry them (Notorious writes its own under `notorious`). Unique ids and the nodes an edge
 * joins are checked by `jsonCanvasProblem` beside the schema.
 */
import {
  checkJson,
  fieldsOf,
  list,
  literal,
  number,
  oneOf,
  optional,
  text,
  union,
} from "@notorious/validation";

/**
 * A color as the spec gives one: a hex code or one of its six presets.
 */
const CANVAS_COLOR = optional(text({ max: 7, pattern: /^(?:#[0-9a-fA-F]{6}|[1-6])$/ }));

/**
 * A place or size: the spec's integers.
 */
const WHOLE = number({ min: -Number.MAX_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER, whole: true });

/**
 * What every node holds, whatever its type.
 */
const NODE_PLACE = {
  id: text({ max: 10_000, min: 1 }),
  x: WHOLE,
  y: WHOLE,
  width: WHOLE,
  height: WHOLE,
  color: CANVAS_COLOR,
} as const;

/**
 * A node of each of the spec's four types.
 */
const CANVAS_NODE = union([
  fieldsOf({ ...NODE_PLACE, type: literal("text"), text: text({ max: 10_000_000 }) }),
  fieldsOf({
    ...NODE_PLACE,
    type: literal("file"),
    file: text({ max: 10_000, min: 1 }),
    subpath: optional(text({ max: 10_000, pattern: /^#/ })),
  }),
  fieldsOf({ ...NODE_PLACE, type: literal("link"), url: text({ max: 10_000 }) }),
  fieldsOf({
    ...NODE_PLACE,
    type: literal("group"),
    label: optional(text({ max: 10_000_000 })),
    background: optional(text({ max: 10_000 })),
    backgroundStyle: optional(oneOf(["cover", "ratio", "repeat"])),
  }),
]);

/**
 * A side of a node an edge meets.
 */
const SIDE = optional(oneOf(["top", "right", "bottom", "left"]));

/**
 * The shape at an edge's end.
 */
const END = optional(oneOf(["none", "arrow"]));

/**
 * An edge joining two nodes.
 */
const CANVAS_EDGE = fieldsOf({
  id: text({ max: 10_000, min: 1 }),
  fromNode: text({ max: 10_000, min: 1 }),
  toNode: text({ max: 10_000, min: 1 }),
  fromSide: SIDE,
  toSide: SIDE,
  fromEnd: END,
  toEnd: END,
  color: CANVAS_COLOR,
  label: optional(text({ max: 10_000_000 })),
});

/**
 * A JSON Canvas file's top level.
 */
const JSON_CANVAS = fieldsOf({
  nodes: optional(list(CANVAS_NODE, { max: 1_000_000 })),
  edges: optional(list(CANVAS_EDGE, { max: 1_000_000 })),
});

/**
 * Why `file` is not a valid JSON Canvas 1.0 file, or null when it is: it must parse, match the
 * spec's fields, give every node and edge an id no other has, and join only nodes it holds.
 */
export function jsonCanvasProblem(file: string): string | null {
  const read = checkJson(JSON_CANVAS, file, "canvas");
  if (!read.ok) return `${read.problem.path} ${read.problem.message}`;
  const nodes = read.value.nodes ?? [];
  const edges = read.value.edges ?? [];
  const ids = new Set<string>();
  for (const item of [...nodes, ...edges]) {
    if (ids.has(item.id)) return `uses the id ${item.id} twice`;
    ids.add(item.id);
  }
  const nodeIds = new Set(nodes.map((node) => node.id));
  for (const edge of edges) {
    if (!nodeIds.has(edge.fromNode) || !nodeIds.has(edge.toNode)) {
      return `has the edge ${edge.id} joining a node it does not hold`;
    }
  }
  return null;
}

/**
 * @module
 * Frozen board documents as plain JSON, for the golden-file suite (#1149, ADR-0303). A fixture
 * under `packages/model/tests/fixtures/boards/` holds the root maps of a board as one schema
 * version wrote it. `documentFromRoots` builds a Loro document from it and `rootsOfDocument`
 * reads one back, so a migration is proved against bytes-free, reviewable data: the Loro encoding
 * can change between versions (docs/architecture/collaboration.md), a JSON file cannot.
 *
 * A plain object is a map, a string is a plain value, and two markers say what JSON cannot:
 * `{ "$text": "..." }` is a `LoroText` and `{ "$value": ... }` is one plain value that holds an
 * object or a list (a connector's `waypoints`, an image's `image`) rather than a nested map.
 * A nested map is written as `{ "$map": { ... } }`.
 *
 * The vault tree's movable tree of projects and boards (ADR-0308) is a root that holds
 * `{ "$tree": [ { "data": { ... }, "children": [ ... ] } ] }`: each node is a map of its own
 * fields with the nodes under it, in order. Loro's node ids and positions are left out, since
 * they differ from one run to the next.
 *
 * Nothing here trusts a fixture: a root that is not an object, a nesting past `MAX_DEPTH` and a
 * key named after what every object inherits are refused with a `GoldenError`.
 */
import { FormatError } from "@notorious/validation/errors";
import { LoroMap, LoroText, type LoroTreeNode } from "loro-crdt";
import { CrdtDocument, loroOf } from "../crdt.ts";

/**
 * Why a fixture could not be built.
 */
export class GoldenError extends FormatError {
  constructor(message: string, options: { readonly cause?: unknown } = {}) {
    super({ code: "migration.fixture-malformed", message, cause: options.cause });
    this.name = "GoldenError";
  }
}

/**
 * Any JSON value.
 */
export type GoldenJson =
  | string
  | number
  | boolean
  | null
  | readonly GoldenJson[]
  | { readonly [key: string]: GoldenJson };

/**
 * The root maps of a document, by name: what a fixture holds and what `rootsOfDocument` reads.
 */
export type GoldenRoots = { readonly [root: string]: GoldenJson };

/**
 * The deepest nesting a fixture may have, so a hostile file cannot exhaust the stack.
 */
const MAX_DEPTH = 32;

/**
 * Names no key may take: building a map under one would reach what every object inherits.
 */
const INHERITED = new Set(["__proto__", "constructor", "prototype"]);

/**
 * True for a plain object, which is what JSON gives for an object.
 */
function isRecord(value: unknown): value is { readonly [key: string]: GoldenJson } {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Sets every entry of `entries` on `map`, a nested map or text where the marker says so.
 */
function fill(
  map: LoroMap,
  entries: { readonly [key: string]: GoldenJson },
  depth: number,
  path: string,
): void {
  if (depth > MAX_DEPTH) throw new GoldenError(`${path} is nested deeper than ${MAX_DEPTH}`);
  for (const key of Object.keys(entries)) {
    if (INHERITED.has(key)) throw new GoldenError(`${path} has a key named ${key}`);
    const value = entries[key];
    if (value === undefined) continue;
    const here = `${path}.${key}`;
    if (isRecord(value) && typeof value["$text"] === "string") {
      const text = map.setContainer(key, new LoroText());
      text.insert(0, value["$text"]);
    } else if (isRecord(value) && isRecord(value["$map"])) {
      fill(map.setContainer(key, new LoroMap()), value["$map"], depth + 1, here);
    } else if (isRecord(value) && Object.hasOwn(value, "$value")) {
      map.set(key, value["$value"] ?? null);
    } else {
      map.set(key, value);
    }
  }
}

/**
 * Builds a document holding `roots`, committed as one change. Each root is a map; a root that
 * is not an object is refused.
 */
export function documentFromRoots(roots: GoldenRoots): CrdtDocument {
  const document = CrdtDocument.create();
  const loro = loroOf(document);
  for (const name of Object.keys(roots)) {
    if (INHERITED.has(name)) throw new GoldenError(`a root map is named ${name}`);
    const root = roots[name];
    if (!isRecord(root)) throw new GoldenError(`root ${name} is not an object`);
    const nodes = root["$tree"];
    if (nodes !== undefined) {
      // The vault tree's movable tree of projects and boards (see the module comment).
      if (!Array.isArray(nodes)) throw new GoldenError(`root ${name}: $tree is not a list`);
      fillTree(() => loro.getTree(name).createNode(), nodes, 0, name);
      continue;
    }
    fillRoot(loro.getMap(name), root, name);
  }
  document.commit("golden.built");
  return document;
}

/**
 * Makes the nodes of a tree level, in order, each with its `data` map and its `children`. `make`
 * adds one more node at the end of the level.
 */
function fillTree(
  make: () => LoroTreeNode,
  nodes: readonly GoldenJson[],
  depth: number,
  path: string,
): void {
  if (depth > MAX_DEPTH) throw new GoldenError(`${path} is nested deeper than ${MAX_DEPTH}`);
  nodes.forEach((entry, at) => {
    const here = `${path}[${at}]`;
    if (!isRecord(entry) || !isRecord(entry["data"])) {
      throw new GoldenError(`${here} is not a node with data`);
    }
    const children = entry["children"] ?? [];
    if (!Array.isArray(children)) throw new GoldenError(`${here}.children is not a list`);
    const node = make();
    fill(node.data, entry["data"], depth + 1, `${here}.data`);
    fillTree(() => node.createNode(), children, depth + 1, `${here}.children`);
  });
}

/**
 * Fills a root map: each entry of a root is one item, a map of its own fields.
 */
function fillRoot(
  root: LoroMap,
  items: { readonly [key: string]: GoldenJson },
  path: string,
): void {
  for (const key of Object.keys(items)) {
    if (INHERITED.has(key)) throw new GoldenError(`${path} has a key named ${key}`);
    const item = items[key];
    if (isRecord(item) && !Object.hasOwn(item, "$value")) {
      fill(root.setContainer(key, new LoroMap()), item, 1, `${path}.${key}`);
    } else {
      root.set(key, isRecord(item) ? (item["$value"] ?? null) : (item ?? null));
    }
  }
}

/**
 * The document's root maps as plain JSON, the form a fixture and its expected output are
 * compared in. Text reads as its string.
 */
export function rootsOfDocument(document: CrdtDocument): GoldenRoots {
  const value: unknown = loroOf(document).toJSON();
  if (!isRecord(value)) throw new GoldenError("the document did not read as an object");
  // A root that is a list is a movable tree: its nodes read as `{ data, children }`, without the
  // ids and positions Loro gives them, which differ from one run to the next.
  return Object.fromEntries(
    Object.entries(value).map(([name, root]) => [
      name,
      Array.isArray(root) ? { $tree: treeOf(root, name, 0) } : root,
    ]),
  );
}

/**
 * The nodes of a tree level as a fixture holds them, in order.
 */
function treeOf(nodes: readonly unknown[], path: string, depth: number): GoldenJson[] {
  if (depth > MAX_DEPTH) throw new GoldenError(`${path} is nested deeper than ${MAX_DEPTH}`);
  return nodes.map((node, at) => {
    const meta = isRecord(node) ? node["meta"] : undefined;
    const children = isRecord(node) ? node["children"] : undefined;
    if (!isRecord(meta) || !Array.isArray(children)) {
      throw new GoldenError(`${path}[${at}] did not read as a node`);
    }
    return { data: meta, children: treeOf(children, `${path}[${at}]`, depth + 1) };
  });
}

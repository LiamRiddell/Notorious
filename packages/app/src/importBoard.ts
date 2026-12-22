/**
 * @module
 * Importing into the open board (docs/product/app-flows.md, S-IMPORT): the files the person
 * chose in Windows' Open dialog are read by the page, turned into blocks by `@notorious/model`
 * (one JSON Canvas file, or Markdown files), and added where the person is looking with the
 * same registered commands a person or an agent uses, so the import syncs and undoes like any
 * edit. A file over the limit, or one that is not either format, is refused with nothing added.
 */
import {
  type BoardImport,
  type ImportedBlock,
  type ImportedComment,
  type ImportedConnector,
  type ImportFile,
  importJsonCanvas,
  importMarkdown,
  MAX_IMPORT_BYTES,
} from "@notorious/model/import";
import type { Point } from "@notorious/canvas";
import { isGroupKind, MAX_GROUP_MEMBERS, NOTE } from "@notorious/model/blocks";
import { MAX_PIN_COORDINATE, MAX_SIZE, type Reactor, sameReactor } from "@notorious/protocol";
import { inRuns } from "./duplicateBoard.ts";
import { type CommandCall, newItemId } from "./edits.ts";
import { translate } from "./language.ts";
import { pageFeatureIsOn, REACTIONS_FEATURE } from "./pagePlugins.ts";

/**
 * The file types the Open dialog offers.
 */
export const IMPORT_ACCEPT = ".canvas,.md,.markdown,.txt";

/**
 * A refusal as its toast says it: what is wrong, and that nothing was imported.
 */
export interface ImportRefusal {
  readonly title: string;
  readonly description: string;
}

/**
 * The size of a file as a person reads it ("300 MB", "12 KB").
 */
export function readableSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} bytes`;
}

/**
 * Why files of these sizes cannot be imported together, or null when they can.
 */
export function sizeRefusal(sizes: readonly number[]): ImportRefusal | null {
  const total = sizes.reduce((sum, size) => sum + size, 0);
  if (total <= MAX_IMPORT_BYTES) return null;
  return {
    title: translate("importBoard.tooBig", { count: sizes.length, size: readableSize(total) }),
    description: translate("importBoard.nothingImported"),
  };
}

/**
 * Reads the chosen files by their kind: one `.canvas` file as JSON Canvas, or Markdown and
 * text files as notes. Anything else is refused.
 */
export function readImport(files: readonly ImportFile[]): BoardImport {
  const canvases = files.filter((file) => /\.canvas$/i.test(file.name));
  const markdown = files.filter((file) => /\.(md|markdown|txt)$/i.test(file.name));
  const [canvas] = canvases;
  if (canvas !== undefined && files.length === 1) return importJsonCanvas(canvas.text);
  if (markdown.length === files.length && files.length > 0) return importMarkdown(files);
  return { ok: false, reason: translate("importBoard.chooseOne") };
}

/**
 * What an import added, as its toast says it ("Imported 3 notes from Markdown").
 */
export function importSummary(result: BoardImport & { ok: true }, format: string): string {
  // A group is not a card of its own (ADR-0126).
  const cards = result.blocks.filter((block) => !isGroupKind(block.kind));
  const count = cards.length;
  const notes = cards.every((block) => block.kind === NOTE.kind);
  return translate("importBoard.imported", { kind: notes ? "note" : "card", count, format });
}

/**
 * The call that adds one imported block under its new id, moved by `dx` and `dy`, in the frame
 * it sits in by that frame's new id.
 */
function addCall(
  block: ImportedBlock,
  ids: ReadonlyMap<string, string>,
  dx: number,
  dy: number,
  frameOf: (block: ImportedBlock) => string | null,
): CommandCall {
  const frame = frameOf(block);
  const parent = frame === null ? undefined : ids.get(frame);
  return {
    command: "board.block.add",
    input: {
      block: {
        id: ids.get(block.key),
        kind: block.kind,
        x: block.x + dx,
        y: block.y + dy,
        w: block.w,
        h: block.h,
        title: block.title,
        ...(block.text === "" ? {} : { text: block.text }),
        ...(parent === undefined ? {} : { parent }),
        ...(Object.keys(block.style).length === 0 ? {} : { style: block.style }),
        ...(block.target === undefined ? {} : { target: block.target }),
        ...(block.preset === undefined ? {} : { preset: block.preset }),
        ...(block.contentHidden === true ? { contentHidden: true } : {}),
        ...(block.clip === true ? { clip: true } : {}),
        ...(block.rotation === undefined ? {} : { rotation: block.rotation }),
        ...(block.flipX === true ? { flipX: true } : {}),
        ...(block.flipY === true ? { flipY: true } : {}),
        ...(block.href === undefined ? {} : { href: block.href }),
        ...(block.collapsed === true ? { collapsed: true } : {}),
        // Rich text comes in with its marks and lines (ADR-0121).
        ...(block.marks === undefined ? {} : { marks: block.marks }),
        ...(block.lines === undefined ? {} : { lines: block.lines }),
        // A drawing's points, an image's picture and a table's data come in whole.
        ...(block.points === undefined ? {} : { points: block.points }),
        ...(block.image === undefined ? {} : { image: block.image }),
        ...(block.table === undefined ? {} : { table: block.table }),
      },
    },
  };
}

/**
 * The commands an import makes, all of them in order, and the same in the runs to send them in:
 * the adds, each `board.block.group` alone once the blocks it names are on the board, then the
 * locks and the connectors.
 */
export interface ImportCalls {
  readonly calls: CommandCall[];
  readonly runs: CommandCall[][];
  /**
   * The new blocks' ids, and each group's that is made.
   */
  readonly ids: string[];
}

/**
 * The key of the frame an imported block goes in: its parent, or for a member of a group the
 * frame its outermost group sits in, as a group is made by `board.block.group` once its members
 * are on the board (ADR-0126). Null for the board.
 */
function frameFinder(blocks: readonly ImportedBlock[]): (block: ImportedBlock) => string | null {
  const byKey = new Map(blocks.map((block) => [block.key, block]));
  return (block) => {
    let parent = block.parent;
    // Groups first: each was placed after the one holding it, so the walk ends.
    for (let steps = 0; parent !== null && steps <= blocks.length; steps++) {
      const holder = byKey.get(parent);
      if (holder === undefined || !isGroupKind(holder.kind)) return parent;
      parent = holder.parent;
    }
    return null;
  };
}

/**
 * How many groups block `key` sits in among `blocks`.
 */
function groupDepth(byKey: ReadonlyMap<string, ImportedBlock>, key: string): number {
  let depth = 0;
  for (let at = byKey.get(key)?.parent ?? null; at !== null && depth <= byKey.size; depth++) {
    at = byKey.get(at)?.parent ?? null;
  }
  return depth;
}

/**
 * The box around a block however it is turned: its middle, half its diagonal out each way.
 */
interface Reach {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * The box `block` covers at any angle.
 */
function reachOf(block: ImportedBlock): Reach {
  const half = Math.hypot(block.w, block.h) / 2;
  const x = block.x + block.w / 2;
  const y = block.y + block.h / 2;
  return { left: x - half, top: y - half, right: x + half, bottom: y + half };
}

/**
 * The box around `reaches`, or null for none.
 */
function reachAround(reaches: readonly Reach[]): Reach | null {
  if (reaches.length === 0) return null;
  return {
    left: Math.min(...reaches.map((reach) => reach.left)),
    top: Math.min(...reaches.map((reach) => reach.top)),
    right: Math.max(...reaches.map((reach) => reach.right)),
    bottom: Math.max(...reaches.map((reach) => reach.bottom)),
  };
}

/**
 * Whether a group may be made around members that cover `reach`: two to MAX_GROUP_MEMBERS of
 * them, no wider or taller than a block can be, as `board.block.group` takes them.
 */
function groupable(count: number, reach: Reach | null): boolean {
  if (count < 2 || count > MAX_GROUP_MEMBERS || reach === null) return false;
  return reach.right - reach.left < MAX_SIZE && reach.bottom - reach.top < MAX_SIZE;
}

/**
 * One `board.block.group` call per imported group that `board.block.group` takes, the innermost
 * first, so a group made earlier is a member of the next. A group it would refuse (fewer than two
 * members, too many, or spread too far) gives its members to the group around it. Answers the
 * calls and the ids of the groups they make.
 */
function groupCalls(
  blocks: readonly ImportedBlock[],
  ids: ReadonlyMap<string, string>,
): { readonly calls: CommandCall[]; readonly made: string[] } {
  const byKey = new Map(blocks.map((block) => [block.key, block]));
  const groups = blocks.filter((block) => isGroupKind(block.kind))
    .toSorted((first, second) => groupDepth(byKey, second.key) - groupDepth(byKey, first.key));
  // What each group stands for to the group around it: itself once made, else its members, each
  // with the box it covers.
  const standsFor = new Map<string, { id: string; reach: Reach }[]>();
  const calls: CommandCall[] = [];
  const made: string[] = [];
  for (const group of groups) {
    const members = blocks.filter((block) => block.parent === group.key).flatMap((block) => {
      if (isGroupKind(block.kind)) return standsFor.get(block.key) ?? [];
      const id = ids.get(block.key);
      return id === undefined ? [] : [{ id, reach: reachOf(block) }];
    });
    const id = ids.get(group.key);
    const reach = reachAround(members.map((member) => member.reach));
    if (id === undefined || reach === null || !groupable(members.length, reach)) {
      standsFor.set(group.key, members);
      continue;
    }
    standsFor.set(group.key, [{ id, reach }]);
    calls.push({
      command: "board.block.group",
      input: { blocks: members.map((member) => member.id), id },
    });
    made.push(id);
  }
  return { calls, made };
}

/**
 * An imported connector's waypoints moved with the blocks, as a free end is (ADR-0198), or
 * nothing when it has none.
 */
function shiftedWaypoints(
  connector: ImportedConnector,
  dx: number,
  dy: number,
): { waypoints?: Array<{ x: number; y: number }> } {
  if (connector.waypoints === undefined) return {};
  return { waypoints: connector.waypoints.map((point) => ({ x: point.x + dx, y: point.y + dy })) };
}

/**
 * The most reactions one import makes. A file says who reacted, and an import makes only the
 * importer's own (#894, ADR-0184), a few at most; the cap keeps a file naming the importer under
 * thousands of emoji from queueing thousands of calls.
 */
export const MAX_IMPORTED_REACTIONS = 2_000;

/**
 * One `board.block.react` call for each reaction the importer made on an imported block before,
 * as the file lists it. The server names the author from the session, so a reaction naming anyone
 * else is not made: an import never reacts on another person's behalf. Nothing is made before
 * presence has said who the importer is.
 */
function ownReactionCalls(
  blocks: readonly ImportedBlock[],
  ids: ReadonlyMap<string, string>,
  self: Reactor | null,
): CommandCall[] {
  // Reactions held back for the alpha (ADR-0421) make no reaction; the import still makes every block.
  if (self === null || !pageFeatureIsOn(REACTIONS_FEATURE)) return [];
  const calls: CommandCall[] = [];
  for (const block of blocks) {
    const id = ids.get(block.key);
    for (const reaction of block.reactions ?? []) {
      if (id === undefined || !reaction.by.some((by) => sameReactor(by, self))) continue;
      if (calls.length >= MAX_IMPORTED_REACTIONS) return calls;
      calls.push({ command: "board.block.react", input: { id, emoji: reaction.emoji, on: true } });
    }
  }
  return calls;
}

/**
 * Where an imported thread is pinned on the board being made, or null when what it was pinned to
 * is not there: a block the import did not make, or a connector it left out. A point moves with
 * the blocks and is held within the board.
 */
function commentAnchor(
  pin: ImportedComment["pin"],
  blocks: ReadonlySet<string>,
  ids: ReadonlyMap<string, string>,
  connectors: ReadonlyMap<string, string>,
  shift: Point,
): Record<string, unknown> | null {
  if (pin.type === "board") {
    const hold = (value: number) =>
      Math.min(MAX_PIN_COORDINATE, Math.max(-MAX_PIN_COORDINATE, value));
    return { type: "board", x: hold(pin.x + shift.x), y: hold(pin.y + shift.y) };
  }
  if (pin.type === "block") {
    const block = ids.get(pin.node);
    if (block === undefined || !blocks.has(block)) return null;
    return { type: "block", block, x: pin.x, y: pin.y };
  }
  const connector = connectors.get(pin.edge);
  return connector === undefined ? null : { type: "connector", connector, along: pin.along };
}

/**
 * The calls that start an import's comment threads, in rounds. Round 0 starts every thread with its
 * first message; round `n` posts every thread's message `n`; the last round resolves the threads
 * the file said were resolved, since a reply reopens a thread. Messages go round by round, never
 * together, so each is stamped a later time than the one before it in its thread. A thread pinned
 * to something the import did not make is left out, and the import never posts as anyone but the
 * importer (ADR-0212).
 */
function commentRounds(
  comments: readonly ImportedComment[],
  anchorOf: (pin: ImportedComment["pin"]) => Record<string, unknown> | null,
  newThreadId: () => string,
): CommandCall[][] {
  const threads = comments.flatMap((comment) => {
    const anchor = anchorOf(comment.pin);
    return anchor === null ? [] : [{ id: newThreadId(), anchor, comment }];
  });
  const rounds: CommandCall[][] = [];
  const deepest = Math.max(0, ...threads.map((thread) => thread.comment.messages.length));
  for (let round = 0; round < deepest; round++) {
    rounds.push(threads.flatMap(({ id, anchor, comment }): CommandCall[] => {
      const message = comment.messages[round];
      if (message === undefined) return [];
      return round === 0
        ? [{ command: "board.comment.add", input: { id, anchor, text: message } }]
        : [{ command: "board.comment.reply", input: { thread: id, text: message } }];
    }));
  }
  const resolves = threads.filter((thread) => thread.comment.resolved).map(({ id }) => ({
    command: "board.comment.resolve",
    input: { thread: id },
  }));
  return resolves.length === 0 ? rounds : [...rounds, resolves];
}

/**
 * Where the import's blocks went: their new ids, which of them were added, and the shift every
 * point moves by.
 */
interface Placement {
  readonly ids: ReadonlyMap<string, string>;
  readonly added: ReadonlySet<string>;
  readonly dx: number;
  readonly dy: number;
}

/**
 * The `board.connector.add` calls for an import's connectors, each given a new id, and the new id
 * of each connector by the id its edge had in the file (the first edge of an id keeps it, for a
 * comment pinned to that edge). A line to a group the import did not make goes with it.
 */
function connectorCalls(
  connectors: readonly ImportedConnector[],
  placement: Placement,
  newConnectorId: () => string,
): {
  readonly calls: CommandCall[];
  readonly locks: CommandCall[];
  readonly ids: Map<string, string>;
} {
  const { ids, added, dx, dy } = placement;
  const end = (target: ImportedConnector["from"]) =>
    typeof target === "string" ? ids.get(target) : { x: target.x + dx, y: target.y + dy };
  const calls: CommandCall[] = [];
  const edgeIds = new Map<string, string>();
  const locked: string[] = [];
  for (const connector of connectors) {
    const ends = [end(connector.from), end(connector.to)];
    if (ends.some((target) => typeof target === "string" && !added.has(target))) continue;
    const connectorId = newConnectorId();
    if (connector.edge !== undefined && !edgeIds.has(connector.edge)) {
      edgeIds.set(connector.edge, connectorId);
    }
    calls.push({
      command: "board.connector.add",
      input: {
        id: connectorId,
        from: end(connector.from),
        to: end(connector.to),
        // Its labels whole when it has places for them (ADR-0176), else its one label.
        ...(connector.labels !== undefined
          ? { labels: connector.labels }
          : connector.label === ""
          ? {}
          : { label: connector.label }),
        ...shiftedWaypoints(connector, dx, dy),
        ...(connector.fromSide === undefined ? {} : { fromAnchor: connector.fromSide }),
        ...(connector.toSide === undefined ? {} : { toAnchor: connector.toSide }),
        style: { shape: "straight", ...connector.style },
      },
    });
    if (connector.locked === true) locked.push(connectorId);
  }
  return {
    calls,
    // A line exported locked in place is locked again, in runs after the one that draws it: a
    // command names only what the board holds before it (#1099).
    locks: locked.map((id): CommandCall => ({ command: "board.block.lock", input: { ids: [id] } })),
    ids: edgeIds,
  };
}

/**
 * The commands that add an import's blocks and connectors, the middle of them all at `center`,
 * each block given a new id; an edge without a shape runs straight, as `board.connector.add`
 * would otherwise make it elbowed (#57). Answers the calls, the runs to send them in and the new
 * blocks' ids.
 */
export function importCalls(
  result: BoardImport & { ok: true },
  center: Point,
  newBlockId: () => string,
  newConnectorId: () => string,
  self: Reactor | null = null,
  newThreadId: () => string = () => newItemId("m"),
): ImportCalls {
  const left = Math.min(...result.blocks.map((block) => block.x));
  const top = Math.min(...result.blocks.map((block) => block.y));
  const right = Math.max(...result.blocks.map((block) => block.x + block.w));
  const bottom = Math.max(...result.blocks.map((block) => block.y + block.h));
  const dx = Math.round(center.x - (left + right) / 2);
  const dy = Math.round(center.y - (top + bottom) / 2);
  const ids = new Map(result.blocks.map((block) => [block.key, newBlockId()]));
  const frameOf = frameFinder(result.blocks);
  const cards = result.blocks.filter((block) => !isGroupKind(block.kind));
  const adds = [
    ...cards.map((block) => addCall(block, ids, dx, dy, frameOf)),
    ...ownReactionCalls(cards, ids, self),
  ];
  const grouping = groupCalls(result.blocks, ids);
  const calls: CommandCall[] = [];
  const added = new Set([...cards.flatMap((block) => ids.get(block.key) ?? []), ...grouping.made]);
  // A block exported locked in place is locked again once added, one call each, so no run of the
  // import grows past what one change takes (#132).
  for (const block of result.blocks) {
    const id = ids.get(block.key);
    if (block.locked && id !== undefined && added.has(id)) {
      calls.push({ command: "board.block.lock", input: { ids: [id] } });
    }
  }
  // Connectors come after every block they join; a free end moves with the blocks (ADR-0089).
  const lines = connectorCalls(result.connectors, { ids, added, dx, dy }, newConnectorId);
  calls.push(...lines.calls);
  const connectorIds = lines.ids;
  // Comment threads come last, once the blocks and lines they are pinned to are on the board.
  const cardIds = new Set(cards.flatMap((block) => ids.get(block.key) ?? []));
  const rounds = commentRounds(
    result.comments ?? [],
    (pin) => commentAnchor(pin, cardIds, ids, connectorIds, { x: dx, y: dy }),
    newThreadId,
  );
  return {
    calls: [...adds, ...grouping.calls, ...calls, ...lines.locks, ...rounds.flat()],
    runs: [
      ...inRuns(adds),
      ...grouping.calls.map((call) => [call]),
      ...inRuns(calls),
      ...inRuns(lines.locks),
      ...rounds.flatMap(inRuns),
    ],
    ids: [...added],
  };
}

/**
 * @module
 *
 * The connector edits of a command run on a draft: drawing, styling, labeling, reversing, bending, reconnecting and cutting lines.
 */
import {
  type ConnectorLabel,
  LABEL_COLOR,
  LABEL_DEFAULT_SIZE,
  LABEL_ID,
  LABEL_ORIENTATION,
  LABEL_POSITION,
  LABEL_SIZE,
  LABEL_TEXT,
  labelOrder,
  labelsOf,
  MAX_CONNECTOR_LABELS,
} from "@notorious/protocol";
import { check, object, optional, text } from "@notorious/validation";
import { fallbackWhenExpected } from "@notorious/validation/errors";
import {
  checkConnectorStylePatch,
  type ConnectorStyle,
  ConnectorStyleError,
  type ConnectorStylePatch,
  isPlainStyle,
  plainConnectorStyle,
  readAnchor,
  sameTarget,
} from "@notorious/model/blocks";
import { type CommandDraft, isItemId } from "./commandDraft.ts";
import { draftEnd } from "./blockDraftEdits.ts";

/**
 * Adds a connector between two blocks that exist, or with a free end at a point (ADR-0089).
 */
export function connectInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const { id } = input;
  if (!isItemId(id) || draft.connectors.has(id)) return "not a new id";
  const from = draftEnd(draft, input["from"]);
  const to = draftEnd(draft, input["to"]);
  if (from === undefined || to === undefined) return "no such block";
  if (sameTarget(from, to)) return "not two ends";
  // Each end keeps where it attaches, as the board does (ADR-0083); a free end attaches nowhere.
  const fromAnchor = typeof from === "string" ? readAnchor(input["fromAnchor"]) : "auto";
  const toAnchor = typeof to === "string" ? readAnchor(input["toAnchor"]) : "auto";
  // A new line runs elbowed unless its style says otherwise, as board.connector.add makes it (#57).
  const given = input["style"];
  const plain = typeof given === "object" && given !== null &&
    !Array.isArray(given);
  const style = lineStyleOf(
    given === undefined ? { shape: "elbowed" } : plain ? { shape: "elbowed", ...given } : given,
  );
  if (style === null) return "not a line style";
  draft.connectors.set(id, {
    id,
    from,
    to,
    label: "",
    fromAnchor,
    toAnchor,
    ...(isPlainStyle(style) ? {} : { style }),
  });
  draft.changedConnectors.add(id);
  return undefined;
}

/**
 * A line style given to the draft, checked as the board checks it; `{}` for none, null for one
 * the board refuses.
 */
function lineStyleOf(value: unknown): ConnectorStyle | null {
  if (value === undefined) return {};
  try {
    const patch = checkConnectorStylePatch(value);
    return withLinePatch(undefined, patch);
  } catch (error) {
    // The board refuses a style it does not read with a ConnectorStyleError; that refusal is the
    // answer here.
    return fallbackWhenExpected(error, null, ConnectorStyleError);
  }
}

/**
 * A style with a patch over it: each field set, each null taken away (ADR-0100), and a straight
 * shape stored as none, as the board stores it (#57).
 */
function withLinePatch(
  style: ConnectorStyle | undefined,
  patch: ConnectorStylePatch,
): ConnectorStyle {
  const next: Record<string, string | number> = {};
  for (const [field, value] of Object.entries({ ...style, ...patch })) {
    if (typeof value === "string" || typeof value === "number") {
      next[field] = value;
    }
  }
  const { shape, ...rest } = plainConnectorStyle(next);
  return shape === "straight" ? rest : { ...rest, ...(shape === undefined ? {} : { shape }) };
}

/**
 * Restyles connectors `ids` on the draft, as `board.connector.style` does (#62): every one must
 * be there and the patch one the board takes, or none changes.
 */
export function styleLinesInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const { ids } = input;
  if (!Array.isArray(ids) || ids.length === 0) return "no connectors named";
  const named = ids.filter((id): id is string => typeof id === "string");
  if (
    named.length !== ids.length || named.some((id) => !draft.connectors.has(id))
  ) {
    return "no such connector";
  }
  let patch: ConnectorStylePatch;
  try {
    patch = checkConnectorStylePatch(input["patch"]);
  } catch (error) {
    // The board refuses a style it does not read with a ConnectorStyleError; the fake says so as
    // it does.
    return fallbackWhenExpected(error, "not a line style", ConnectorStyleError);
  }
  // Apply the patch to each connector, dropping a style that comes out plain.
  for (const id of named) {
    const connector = draft.connectors.get(id);
    if (connector === undefined) continue;
    const { style: _style, ...rest } = connector;
    const style = withLinePatch(connector.style, patch);
    draft.connectors.set(id, {
      ...rest,
      ...(isPlainStyle(style) ? {} : { style }),
    });
    draft.changedConnectors.add(id);
  }
  return undefined;
}

/**
 * What `board.connector.label` takes, checked as the command checks it.
 */
const LABEL_INPUT = object({
  id: text({ max: 64 }),
  label: optional(LABEL_ID),
  text: optional(LABEL_TEXT),
  position: optional(LABEL_POSITION),
  orientation: optional(LABEL_ORIENTATION),
  size: optional(LABEL_SIZE),
  color: optional(LABEL_COLOR),
});

/**
 * Sets one label of a connector on the draft, as `board.connector.label` does (#67): fields left
 * out stay, a new label takes the middle and needs text, empty text removes one, at most
 * MAX_CONNECTOR_LABELS a line, the first free `l1` to `l20` when no id is given.
 */
export function labelInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const read = check(LABEL_INPUT, input);
  if (!read.ok) return "not a label the board takes";
  const { id, label, ...fields } = read.value;
  const connector = draft.connectors.get(id);
  if (connector === undefined) return "no such connector";
  // The label named, or the first free id for a new one.
  const labels = labelsOf(connector);
  const taken = new Set(labels.map((each) => each.id));
  const named = label ??
    Array.from({ length: MAX_CONNECTOR_LABELS }, (_, at) => `l${at + 1}`)
      .find((each) => !taken.has(each));
  if (named === undefined) return "a line carries at most 20 labels";
  // Empty text removes a label; a new one needs text and room on the line.
  const known = labels.find((each) => each.id === named);
  if (fields.text === "") {
    if (known === undefined) return "no such label";
    return setLabels(draft, id, labels.filter((each) => each.id !== named));
  }
  if (
    known === undefined &&
    (fields.text === undefined || labels.length >= MAX_CONNECTOR_LABELS)
  ) {
    return "a new label needs text, and a line holds at most 20";
  }
  const { orientation, size, color, ...rest } = {
    ...known ?? { id: named, text: "", position: 0.5 },
    ...fields,
  };
  // Each default is stored as none, as the board stores it (#108).
  const next: ConnectorLabel = {
    ...rest,
    ...(orientation === "aligned" ? { orientation } : {}),
    ...(size === undefined || size === LABEL_DEFAULT_SIZE ? {} : { size }),
    ...(color === undefined || color === "auto" ? {} : { color }),
  };
  return setLabels(draft, id, [
    ...labels.filter((each) => each.id !== named),
    next,
  ]);
}

/**
 * Writes a connector's labels on the draft, in order along the line, `label` the first's text.
 */
function setLabels(
  draft: CommandDraft,
  id: string,
  labels: readonly ConnectorLabel[],
): undefined {
  const connector = draft.connectors.get(id);
  if (connector === undefined) return undefined;
  const sorted = [...labels].sort(labelOrder);
  const { labels: _labels, ...rest } = connector;
  draft.connectors.set(id, {
    ...rest,
    label: sorted[0]?.text ?? "",
    ...(sorted.length === 0 ? {} : { labels: sorted }),
  });
  draft.changedConnectors.add(id);
  return undefined;
}

/**
 * Reverses connectors `ids` on the draft, as `board.connector.reverse` does (#62): the ends swap
 * with their anchors and the caps stay.
 */
export function reverseInDraft(draft: CommandDraft, ids: unknown): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return "no connectors named";
  const named = ids.filter((id): id is string => typeof id === "string");
  if (
    named.length !== ids.length || named.some((id) => !draft.connectors.has(id))
  ) {
    return "no such connector";
  }
  for (const id of named) {
    const connector = draft.connectors.get(id);
    if (connector === undefined) continue;
    draft.connectors.set(id, {
      ...connector,
      from: connector.to,
      to: connector.from,
      fromAnchor: connector.toAnchor ?? "auto",
      toAnchor: connector.fromAnchor ?? "auto",
    });
    draft.changedConnectors.add(id);
  }
  return undefined;
}

/**
 * A number held under `key` of a value, or undefined.
 */
function readNumber(value: unknown, key: string): number | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const found = Object.entries(value).find(([name]) => name === key)?.[1];
  return typeof found === "number" ? found : undefined;
}

/**
 * Sets the points a connector bends through in the draft, as `board.connector.waypoints.set`
 * does (#102): the whole list, and an empty one straightens the line.
 */
export function bendInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const { id, points } = input;
  const connector = typeof id === "string" ? draft.connectors.get(id) : undefined;
  if (connector === undefined || typeof id !== "string") {
    return "no such connector";
  }
  if (!Array.isArray(points)) return "not a list of points";
  const listed = points.flatMap((point: unknown) => {
    const x = readNumber(point, "x");
    const y = readNumber(point, "y");
    return x === undefined || y === undefined ? [] : [{ x, y }];
  });
  if (listed.length !== points.length) return "not points";
  const { waypoints: _before, ...rest } = connector;
  draft.connectors.set(
    id,
    listed.length === 0 ? rest : { ...rest, waypoints: listed },
  );
  draft.changedConnectors.add(id);
  return undefined;
}

/**
 * Moves one end of a connector in the draft, as `board.connector.reconnect` does (#48): the
 * connector and the block must be there; with `point` instead, the end is freed there
 * (ADR-0089), unless the other end is free at that point.
 */
export function reconnectInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const { id, end, block, point, anchor } = input;
  const connector = typeof id === "string" ? draft.connectors.get(id) : undefined;
  if (connector === undefined || typeof id !== "string") {
    return "no such connector";
  }
  // Exactly one of a block and a free point names the new end.
  if ((block === undefined) === (point === undefined)) {
    return "not one of block and point";
  }
  const target = draftEnd(draft, block ?? point);
  if (target === undefined) return "no such block";
  const other = end === "from" ? connector.to : connector.from;
  if (typeof target !== "string" && sameTarget(target, other)) {
    return "not two ends";
  }
  // Move the end named, keeping the other as it was.
  const read = typeof target === "string" ? readAnchor(anchor) : "auto";
  const moved = end === "from"
    ? { ...connector, from: target, fromAnchor: read }
    : end === "to"
    ? { ...connector, to: target, toAnchor: read }
    : undefined;
  if (moved === undefined) return "not an end";
  draft.connectors.set(id, moved);
  draft.changedConnectors.add(id);
  return undefined;
}

/**
 * Floats the pinned ends of connectors `ids` in the draft, both or the one named, as
 * `board.connector.float` does (#523): each becomes an `auto` end on its own block. Every
 * connector must be there, or none changes.
 */
export function floatInDraft(
  draft: CommandDraft,
  input: Readonly<Record<string, unknown>>,
): string | undefined {
  const { ids, end } = input;
  if (!Array.isArray(ids) || ids.length === 0) return "no connectors named";
  const ends = end === "from" || end === "to" ? [end] : ["from", "to"];
  const named = ids.filter((id): id is string => typeof id === "string");
  if (
    named.length !== ids.length || named.some((id) => !draft.connectors.has(id))
  ) {
    return "no such connector";
  }
  // Reconnect each pinned end to its block with an auto anchor; the first refusal stops.
  for (const id of named) {
    const connector = draft.connectors.get(id);
    if (connector === undefined) continue;
    for (const each of ends) {
      const block = each === "from" ? connector.from : connector.to;
      const anchor = each === "from" ? connector.fromAnchor : connector.toAnchor;
      if (typeof block !== "string" || (anchor ?? "auto") === "auto") continue;
      const refused = reconnectInDraft(draft, {
        id,
        end: each,
        block,
        anchor: "auto",
      });
      if (refused !== undefined) return refused;
    }
  }
  return undefined;
}

/**
 * Takes connectors `ids` off the draft, as `board.connectors.remove` does (#44): every one must
 * be there, or none goes.
 */
export function disconnectInDraft(
  draft: CommandDraft,
  ids: unknown,
): string | undefined {
  if (!Array.isArray(ids) || ids.length === 0) return "no connectors named";
  const named = ids.filter((id): id is string => typeof id === "string");
  if (
    named.length !== ids.length || named.some((id) => !draft.connectors.has(id))
  ) {
    return "no such connector";
  }
  for (const id of named) draft.connectors.delete(id);
  return undefined;
}

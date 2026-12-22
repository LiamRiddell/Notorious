/**
 * @module
 * How a connector keeps its labels (#67, ADR-0176). A connector's map holds `labels`, a map from
 * each label's id to the label's own map of `text`, `position`, `orientation` (left out when
 * horizontal), `size` (left out at LABEL_DEFAULT_SIZE) and `color` (left out for the theme's own,
 * #108, ADR-0211), so two people changing different labels, or different fields of one label, both
 * keep their change. A connector from before labels had places holds one `label` string; it reads
 * as a label with the id `label` at the line's middle until an edit first touches the connector's
 * labels, which moves it into `labels` and clears the string in the same change.
 *
 * Reads are lenient: an entry whose id, text or position this build cannot read is left out or
 * read as the middle, a size or color it cannot read reads as the default, text past
 * MAX_LABEL_TEXT is cut on a whole character, and no more than MAX_CONNECTOR_LABELS are read. What is stored is never rewritten by a read.
 *
 * ```mermaid
 * flowchart LR
 *   MAP["labels: id to text, position, orientation, size, color"] --> READ["readLabels: checked, in order"]
 *   OLD["label: one string, before places"] -->|"no labels map"| READ
 *   EDIT["a label edit"] -->|"first moves the string in"| MAP
 * ```
 */
import { LoroMap } from "loro-crdt";
import {
  type ConnectorLabel,
  ITEM_ID_PATTERN,
  LABEL_DEFAULT_SIZE,
  LABEL_MIDDLE,
  labelOrder,
  type LabelOrientation,
  MAX_CONNECTOR_LABELS,
  MAX_LABEL_TEXT,
} from "@notorious/protocol";
import { labelColor, labelSize } from "./labelLook.ts";
import { cutWhole } from "./textCut.ts";

/**
 * The connector's key holding its labels.
 */
export const LABELS_KEY = "labels";

/**
 * The connector's key holding its one label from before labels had places.
 */
export const OLD_LABEL_KEY = "label";

/**
 * The id the label from before labels had places reads as.
 */
export const OLD_LABEL_ID = "label";

/**
 * What a label's fields are read from: a connector's map, or one entry of its labels.
 */
interface Readable {
  get(key: string): unknown;
}

/**
 * One label's fields an edit sets; each left out stays as it is.
 */
export interface LabelFields {
  readonly text?: string;
  readonly position?: number;
  readonly orientation?: LabelOrientation;
  readonly size?: number;
  readonly color?: string;
}

/**
 * A stored label's size and color, each left out at its default or when it cannot be read.
 */
function labelLook(value: Readable): { readonly size?: number; readonly color?: string } {
  const size = labelSize(value.get("size"));
  const color = labelColor(value.get("color"));
  return {
    ...(size === undefined || size === LABEL_DEFAULT_SIZE ? {} : { size }),
    ...(color === undefined || color === "auto" ? {} : { color }),
  };
}

/**
 * One stored label, or undefined when its id or text cannot be read.
 */
function readLabelEntry(id: string, value: unknown): ConnectorLabel | undefined {
  if (!ITEM_ID_PATTERN.test(id) || !(value instanceof LoroMap)) return undefined;
  const text = value.get("text");
  if (typeof text !== "string" || text === "") return undefined;
  const position = value.get("position");
  const placed = typeof position === "number" && position >= 0 && position <= 1;
  return {
    id,
    text: cutWhole(text, MAX_LABEL_TEXT),
    position: placed ? Object.is(position, -0) ? 0 : position : LABEL_MIDDLE,
    ...(value.get("orientation") === "aligned" ? { orientation: "aligned" as const } : {}),
    ...labelLook(value),
  };
}

/**
 * A connector's labels in order along the line, at most MAX_CONNECTOR_LABELS: those of its
 * `labels` map, or the one string from before labels had places, at the middle.
 */
export function readLabels(connector: Readable): ConnectorLabel[] {
  const stored = connector.get(LABELS_KEY);
  if (stored instanceof LoroMap && stored.size > 0) {
    const labels: ConnectorLabel[] = [];
    // Read key by key, so an id such as `__proto__` stays an ordinary key.
    for (const id of stored.keys()) {
      const label = readLabelEntry(id, stored.get(id));
      if (label !== undefined) labels.push(label);
    }
    return labels.sort(labelOrder).slice(0, MAX_CONNECTOR_LABELS);
  }
  const old = connector.get(OLD_LABEL_KEY);
  if (typeof old !== "string" || old === "") return [];
  return [{ id: OLD_LABEL_ID, text: cutWhole(old, MAX_LABEL_TEXT), position: LABEL_MIDDLE }];
}

/**
 * The text of a connector's first label along the line, or `""` with none: what a read answered
 * before labels had places.
 */
export function firstLabelText(labels: readonly ConnectorLabel[]): string {
  return labels[0]?.text ?? "";
}

/**
 * A connector's `labels` field: its labels when it has some, nothing when it has none, so a
 * connector without labels reads as one from before them.
 */
export function labelsField(labels: ConnectorLabel[]): { readonly labels?: ConnectorLabel[] } {
  return labels.length === 0 ? {} : { labels };
}

/**
 * A connector's labels map, made when it has none, with the label from before labels had places
 * moved into it and its string cleared.
 */
export function labelsMap(connector: LoroMap): LoroMap {
  const stored = connector.get(LABELS_KEY);
  const labels = stored instanceof LoroMap
    ? stored
    : connector.setContainer(LABELS_KEY, new LoroMap());
  const old = connector.get(OLD_LABEL_KEY);
  if (typeof old === "string" && old !== "") {
    if (labels.size === 0) {
      writeLabel(labels, OLD_LABEL_ID, {
        text: cutWhole(old, MAX_LABEL_TEXT),
        position: LABEL_MIDDLE,
      });
    }
    connector.delete(OLD_LABEL_KEY);
  }
  return labels;
}

/**
 * Writes checked fields of label `id` into a labels map: empty text removes the label, other
 * fields are set, and a horizontal orientation, the default size and the theme's color are each
 * stored as none.
 */
export function writeLabel(labels: LoroMap, id: string, fields: LabelFields): void {
  if (fields.text === "") {
    labels.delete(id);
    return;
  }
  const stored = labels.get(id);
  const label = stored instanceof LoroMap ? stored : labels.setContainer(id, new LoroMap());
  if (fields.text !== undefined) label.set("text", fields.text);
  if (fields.position !== undefined) label.set("position", fields.position);
  if (fields.orientation === "aligned") label.set("orientation", "aligned");
  else if (fields.orientation === "horizontal") label.delete("orientation");
  if (fields.size === LABEL_DEFAULT_SIZE) label.delete("size");
  else if (fields.size !== undefined) label.set("size", fields.size);
  if (fields.color === "auto") label.delete("color");
  else if (fields.color !== undefined) label.set("color", fields.color);
}

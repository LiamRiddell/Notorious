/**
 * @module
 * Held edits rebased after an update (ADR-0408 §3, #1717). A device that learned of a floor above
 * its installed plugin kept its later edits of that plugin's content on the device, never synced.
 * After the update it brings them across: its copy at the base (everything it had pushed or
 * imported) and its copy with the held edits are both taken through the plugin's steps to the
 * installed version, what the held edits changed between the two is read root by root as edits,
 * and those edits are applied, as new changes under a fresh peer, onto the vault's current state.
 * Map and item edits follow everything the device now sees, as a person's later edits would. A
 * text the vault changed since the base is never merged silently: the held text is answered as a
 * conflict copy for the person to place.
 *
 * ```mermaid
 * flowchart LR
 *   BASE["The device's copy at its base"] --> STEPS["The plugin's steps to the installed version"]
 *   HELD["Its copy with the held edits"] --> STEPS
 *   STEPS --> DELTA["What the held edits changed, as edits"]
 *   VAULT["The vault's current state, a fresh peer"] --> APPLY["The edits applied as new changes"]
 *   DELTA --> APPLY
 * ```
 */
import type { ContentEdit, ContentTypePart, PlanDocument, PlanEntry } from "@notorious/plugins";
import { CrdtDocument } from "../crdt.ts";
import {
  applyContentEdits,
  contentVersion,
  markContentVersion,
  planDocumentOf,
} from "./contentDocument.ts";
import { MAX_STEP_EDITS } from "./contentSteps.ts";

/**
 * A held text the vault changed since the base, for the person to place.
 */
export interface ConflictCopy {
  readonly root: string;
  readonly text: string;
}

/**
 * What a rebase made: the document at the vault's state with the held edits applied as new
 * changes, how many edits that took, and the texts answered as conflict copies.
 */
export interface Rebased {
  readonly document: CrdtDocument;
  readonly edits: number;
  readonly conflicts: readonly ConflictCopy[];
}

/**
 * `document` taken through the steps of `part` from its version up to `installed`, expand and
 * contract both when `contract`, as one copy.
 */
function stepped(
  document: CrdtDocument,
  part: ContentTypePart,
  installed: number,
  contract: boolean,
): CrdtDocument {
  const copy = CrdtDocument.create();
  copy.import(document.exportSince(null));
  for (let version = contentVersion(copy); version < installed; version += 1) {
    const step = part.steps.find((each) => each.from === version);
    if (step === undefined) break;
    applyContentEdits(
      copy,
      part,
      step.migrate(planDocumentOf(copy, part, !contract)),
      MAX_STEP_EDITS,
    );
    if (contract && step.contract !== undefined) {
      applyContentEdits(copy, part, step.contract(planDocumentOf(copy, part)), MAX_STEP_EDITS);
    }
    markContentVersion(copy, version + 1);
    copy.commit(`content.step:${part.type}:${version}->${version + 1}`);
  }
  return copy;
}

/**
 * A root's entries by key.
 */
function byKey(view: PlanDocument, root: string): Map<string, PlanEntry> {
  return new Map(view.page(root, 0, view.size(root)).map((entry) => [entry.key, entry]));
}

/**
 * The edits that take a map, pointer, list or tree root of `before` to `after`.
 */
function itemDelta(
  root: string,
  kind: string,
  before: PlanDocument,
  after: PlanDocument,
): ContentEdit[] {
  const was = byKey(before, root);
  const now = byKey(after, root);
  const edits: ContentEdit[] = [];
  for (const [key, entry] of now) {
    const old = was.get(key);
    if (old !== undefined && JSON.stringify(old.value) === JSON.stringify(entry.value)) continue;
    const tree = kind === "tree" && old === undefined;
    edits.push(
      tree
        ? { operation: "set", root, key, value: entry.value, parent: entry.parent ?? null }
        : { operation: "set", root, key, value: entry.value },
    );
  }
  for (const key of was.keys()) {
    if (!now.has(key)) edits.push({ operation: "set", root, key, value: null });
  }
  return edits;
}

/**
 * The change that takes text `before` to `after`: what they share at each end is kept.
 */
function textChange(root: string, before: string, after: string): ContentEdit | null {
  if (before === after) return null;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = 0;
  while (
    end < before.length - start && end < after.length - start &&
    before[before.length - 1 - end] === after[after.length - 1 - end]
  ) end++;
  const removed = before.length - start - end;
  const added = after.slice(start, after.length - end);
  const changes = [
    ...(start > 0 ? [{ retain: start }] : []),
    ...(removed > 0 ? [{ delete: removed }] : []),
    ...(added.length > 0 ? [{ insert: added }] : []),
  ];
  return { operation: "text", root, changes };
}

/**
 * Rebases the edits `document` holds past `base` onto `vault`, the vault's current state, for
 * `part` at data version `installed`. `contract` says whether the vault's floor window has closed,
 * so the held edits are translated into the contracted shape. With a `writer` (a replica id) the
 * new changes are made under a fresh peer of that replica, so a vault chunk can carry them.
 */
export function rebaseHeld(
  document: CrdtDocument,
  base: Uint8Array,
  vault: Uint8Array,
  part: ContentTypePart,
  installed: number,
  contract: boolean,
  writer?: string,
): Rebased {
  const atBase = document.at(base) ?? CrdtDocument.create();
  const before = planDocumentOf(stepped(atBase, part, installed, contract), part);
  const after = planDocumentOf(stepped(document, part, installed, contract), part);
  const rebased = CrdtDocument.create(writer);
  rebased.import(vault);
  const current = planDocumentOf(rebased, part);
  const edits: ContentEdit[] = [];
  const conflicts: ConflictCopy[] = [];
  for (const [root, declared] of Object.entries(part.roots)) {
    if (declared.kind !== "text") {
      edits.push(...itemDelta(root, declared.kind, before, after));
      continue;
    }
    const change = textChange(root, before.text(root), after.text(root));
    if (change === null) continue;
    // A text the vault changed since the base cannot take the held change at its old places.
    if (current.text(root) === before.text(root)) edits.push(change);
    else conflicts.push({ root, text: after.text(root) });
  }
  if (edits.length > 0) {
    applyContentEdits(rebased, part, edits, MAX_STEP_EDITS);
    rebased.commit(`content.rebase:${part.type}`);
  }
  return { document: rebased, edits: edits.length, conflicts };
}

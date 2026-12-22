/**
 * @module
 * A content document's readers, run whatever the switch says (ADR-0406 §2, #1662): search text,
 * the summary and the writers come from the plugin that owns the document's type, called with the
 * plugin on, off or unreleased, so search, export and copy of its content work in the public build.
 * The switch gates commands and views only; these readers never ask the plugin host. The core caps
 * what each answers.
 *
 * What a pointed block reads as (ADR-0404 §2, ADR-0408 §2) is worked out here too: a type no
 * composed plugin registers, or whose plugin is off, is Plugin off; a held-back plugin's is
 * Unreleased; a document whose data version is past the installed plugin's is Newer; and one whose
 * plugin is below the vault's floor needs an update.
 */
import {
  CONTENT_CAPS,
  type PluginHost,
  type PluginId,
  pluginOf,
  type SearchEntry,
} from "@notorious/plugins";
import type { CrdtDocument } from "../crdt.ts";
import { loggedFallback } from "@notorious/validation/errorReports";
import { contentEnvelope, contentVersion, planDocumentOf } from "./contentDocument.ts";
import { contentTypeOf } from "./contentTypeTable.ts";

/**
 * The formats a content type's writers write.
 */
export type ContentFormat = "markdown" | "csv" | "canvas";

/**
 * `text` cut to at most `max` characters, never inside a surrogate pair.
 */
function capped(text: unknown, max: number): string {
  if (typeof text !== "string") return "";
  if (text.length <= max) return text;
  const end = /[\uD800-\uDBFF]/.test(text.charAt(max - 1)) ? max - 1 : max;
  return text.slice(0, end);
}

/**
 * The words search finds a document of `type` by, from its owner's reader whatever the switch
 * says; empty for a type no composed plugin registers.
 */
export function contentSearchText(type: string, document: CrdtDocument): string {
  const joined = contentTypeOf(type);
  if (joined === undefined) return "";
  const read = guardedReader(() => joined.part.searchText(planDocumentOf(document, joined.part)));
  return capped(read, CONTENT_CAPS.searchText);
}

/**
 * The key of the one entry a type without `searchEntries` is searched by.
 */
export const DOCUMENT_ENTRY_KEY = "document";

/**
 * The form of an entry's key: the form of a block id, so search keeps it as it keeps a block.
 */
const ENTRY_KEY = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A document of `type` as search keeps it (ADR-0414 §8): one entry a row from its owner's
 * `searchEntries`, or one `document` entry of its `searchText`, whatever the switch says. At most
 * `CONTENT_CAPS.searchEntries` entries and `CONTENT_CAPS.searchText` characters in all, the entry
 * that reaches the cap cut on a whole character and the rest left out; an entry with a key of no
 * form, a key seen before or text that is no text is dropped. Empty for a type no composed plugin
 * registers, and for a plugin whose reader throws (logged).
 */
export function contentSearchEntries(type: string, document: CrdtDocument): SearchEntry[] {
  const joined = contentTypeOf(type);
  if (joined === undefined) return [];
  const part = joined.part;
  const read = guardedReader(() => {
    const plan = planDocumentOf(document, part);
    if (typeof part.searchEntries !== "function") {
      return [{ key: DOCUMENT_ENTRY_KEY, text: part.searchText(plan) }];
    }
    return part.searchEntries(plan);
  });
  return Array.isArray(read) ? cappedEntries(read) : [];
}

/**
 * The entries a plugin answered that search may keep, within the core's caps.
 */
function cappedEntries(read: readonly unknown[]): SearchEntry[] {
  const kept: SearchEntry[] = [];
  const keys = new Set<string>();
  let room = CONTENT_CAPS.searchText;
  for (const entry of read) {
    if (kept.length >= CONTENT_CAPS.searchEntries || room <= 0) break;
    if (typeof entry !== "object" || entry === null) continue;
    const key: unknown = Reflect.get(entry, "key");
    const text: unknown = Reflect.get(entry, "text");
    if (typeof key !== "string" || !ENTRY_KEY.test(key) || keys.has(key)) continue;
    if (typeof text !== "string") continue;
    const cut = capped(text, room);
    keys.add(key);
    kept.push({ key, text: cut });
    room -= cut.length;
  }
  return kept;
}

/**
 * What a plugin's reader answers, or null when it threw: what it threw is logged (ADR-0321) and
 * the reader's answer is none, so a broken plugin never stops search, export or a header.
 */
function guardedReader(read: () => unknown): unknown {
  try {
    return read();
  } catch (error) {
    return loggedFallback(error, null, "process");
  }
}

/**
 * A document's summary for its block's header, from its owner's reader, at most
 * `CONTENT_CAPS.summary` characters; empty for a type no composed plugin registers.
 */
export function contentSummary(type: string, document: CrdtDocument): string {
  const joined = contentTypeOf(type);
  if (joined === undefined) return "";
  const read = guardedReader(() => joined.part.summary(planDocumentOf(document, joined.part)));
  return capped(read, CONTENT_CAPS.summary);
}

/**
 * A document written in `format` by its owner's writer whatever the switch says, or null when its
 * type is no composed plugin's or its owner writes no such format.
 */
export function contentExport(
  type: string,
  document: CrdtDocument,
  format: ContentFormat,
): unknown {
  const joined = contentTypeOf(type);
  const writer = joined?.part.writers[format];
  if (joined === undefined || writer === undefined) return null;
  return guardedReader(() => writer(planDocumentOf(document, joined.part)));
}

/**
 * What a pointed block shows for a content document it can read.
 */
export type ContentReadState =
  | "loaded"
  | "unreadable"
  | "plugin-off"
  | "unreleased"
  | "newer"
  | "update-required";

/**
 * What a reader needs besides the document: the host of this process, the data version each
 * plugin runs here, and the vault's floor for a plugin (ADR-0408), zero while none is known.
 */
export interface ContentReadContext {
  readonly host: PluginHost;
  readonly installed: (plugin: PluginId) => number;
  readonly floor: (plugin: PluginId) => number;
}

/**
 * The state a block pointing at a document of `type` reads as. A type no composed plugin
 * registers reads as Plugin off, whatever the name.
 */
export function contentReadState(
  type: string,
  document: CrdtDocument,
  context: ContentReadContext,
): ContentReadState {
  const joined = contentTypeOf(type);
  if (joined === undefined || pluginOf(joined.owner) === undefined) return "plugin-off";
  if (contentEnvelope(document) === null) return "unreadable";
  const installed = context.installed(joined.owner);
  if (context.floor(joined.owner) > installed) return "update-required";
  if (contentVersion(document) > installed) return "newer";
  if (context.host.isHeld(joined.owner)) return "unreleased";
  return context.host.isEnabled(joined.owner) ? "loaded" : "plugin-off";
}
